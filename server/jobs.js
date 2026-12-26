// Background jobs stored in SQLite. They keep running when the browser is closed,
// survive a server restart (running jobs are re-queued), and retry with backoff.
const fs = require('fs');
const crypto = require('crypto');
const { db, id, now, J } = require('./db');
const G = require('./ai/gateway');
const A = require('./ai/adapters');
const P = require('./prompts');
const X = require('./docs/extract');
const core = require('./core');

function enqueue(uid, type, refId, payload) {
  const jid = id('j');
  db.prepare('INSERT INTO jobs(id,user_id,type,ref_id,payload,status,created,updated) VALUES(?,?,?,?,?,?,?,?)').run(jid, uid, type, refId, JSON.stringify(payload || {}), 'queued', now(), now());
  return jid;
}
const ctx = (job) => ({
  progress(p, msg) { db.prepare('UPDATE jobs SET progress=?, message=COALESCE(?,message), updated=? WHERE id=?').run(Math.max(0, Math.min(1, p)), msg || null, now(), job.id); if (job.type === 'process_doc') db.prepare('UPDATE documents SET progress=?, updated=? WHERE id=?').run(p, now(), job.ref_id); },
  log(msg) { db.prepare("UPDATE jobs SET log = substr(log || ? || char(10), -20000), message=?, updated=? WHERE id=?").run(new Date().toISOString().slice(11, 19) + ' ' + msg, msg, now(), job.id); }
});

// AI work that was already paid for is kept per document, so a retry continues instead of starting over.
const cached = (docId, k) => db.prepare('SELECT v FROM ai_cache WHERE doc_id=? AND k=?').get(docId, k)?.v ?? null;
const keep = (docId, k, v) => db.prepare('INSERT INTO ai_cache(doc_id,k,v) VALUES(?,?,?) ON CONFLICT(doc_id,k) DO UPDATE SET v=excluded.v').run(docId, k, v);
const waiting = (c) => (ms) => c.log(`Free limit reached, waiting ${Math.ceil(ms / 1000)} s`);

// ---------- document processing ----------
const INLINE_MAX = 14e6; // providers accept about 20 MB per request, and base64 adds a third
const PAGE_TOK = 2000;   // rough size of one page image in tokens, for cost estimates only
// Returns { text: {page: text}, error }: pages read before a failure are kept.
async function ocrPdfPages(uid, docId, buf, pages, c, confirmed) {
  const text = {}; const todo = [];
  for (const p of pages) { const t = cached(docId, 'ocr:' + p); if (t !== null) text[p] = t; else todo.push(p); }
  if (!todo.length) return { text };
  try {
    G.confirmBulk({ uid, task: 'ocr', needs: ['pdf'], inTok: todo.length * PAGE_TOK, outTok: todo.length * 800, confirmed });
    const split = await X.pdfSplitter(buf);
    const queue = []; for (let i = 0; i < todo.length; i += 8) queue.push(todo.slice(i, i + 8));
    while (queue.length) {
      const batch = queue.shift(); const sub = await split(batch);
      const halve = () => { const h = batch.length >> 1; queue.unshift(batch.slice(0, h), batch.slice(h)); };
      if (sub.length > INLINE_MAX && batch.length > 1) { halve(); continue; }
      c.log(`Reading scanned pages ${batch[0]}–${batch[batch.length - 1]} with AI`);
      const r = await G.run({ uid, task: 'ocr', wait: true, onWait: waiting(c), confirmed, prompt: P.ocr('page', `${batch.length} PDF pages, in this order: page numbers ${batch.join(', ')}`), parts: [{ mime: 'application/pdf', data: sub.toString('base64'), estTok: batch.length * PAGE_TOK }], maxOut: 16000, timeout: 280000 });
      if (r.truncated && batch.length > 1) { halve(); continue; }
      const got = {}; const s = r.text.split(/\[Page\s+(\d+)\]/i);
      const labels = []; for (let k = 1; k < s.length; k += 2) labels.push([+s[k], s[k + 1].trim()]);
      const inBatch = labels.length && labels.every(([n]) => batch.includes(n));
      if (!labels.length) got[batch[0]] = r.text;
      else labels.forEach(([n, t], idx) => { const page = inBatch ? n : batch[idx]; if (page) got[page] = (got[page] ? got[page] + '\n' : '') + t; });
      for (const [p, t] of Object.entries(got)) { text[p] = t; keep(docId, 'ocr:' + p, t); }
      c.progress((pages.length - queue.flat().length) / pages.length * 0.95);
    }
    return { text };
  } catch (error) { return { text, error }; }
}
const lastStamp = (t) => { const m = [...t.matchAll(/^\s*\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?/gm)].pop(); return m ? { label: m[1], sec: m[1].split(':').reduce((a, b) => a * 60 + +b, 0) } : null; };
// Returns { text, incomplete }. Gemini first (audio, video, YouTube), then Whisper for files it accepts.
async function transcribeMedia(uid, buf, mime, name, c, youtube, confirmed) {
  const video = mime.startsWith('video/');
  const need = youtube ? 'youtube' : video ? 'video' : 'audio';
  const gem = G.candidates(uid, 'transcribe', [need], G.settings(uid)).all.filter((m) => m.provider === 'gemini' || m.provider === 'mock');
  const mkv = mime === 'video/x-matroska';
  const whisperOk = !youtube && buf.length <= 25e6 && (!video || /mp4|webm/.test(mime));
  let failure = null;
  if (gem.length && !mkv) {
    try {
      // Tokens for the estimate: about 32 per second of audio and 100 per second of video.
      const estTok = youtube ? 360000 : video ? Math.ceil(buf.length / 125000 * 100) : Math.ceil(buf.length / 8000 * 32);
      let part;
      if (youtube) part = { uri: youtube, estTok };
      else if (gem[0].provider === 'mock' || buf.length < INLINE_MAX) part = { mime, data: buf.toString('base64'), estTok };
      else {
        G.confirmBulk({ uid, task: 'transcribe', needs: [need], inTok: estTok, outTok: 30000, confirmed });
        c.log('Uploading the recording to Gemini'); part = { ...await A.geminiUpload(G.keyFor(uid, 'gemini'), buf, mime, name), estTok };
      }
      let text = '', incomplete = false;
      for (let round = 0; round < 8; round++) {
        const from = round ? lastStamp(text) : null;
        c.log(from ? `Long recording: continuing from ${from.label}` : 'Transcribing with ' + gem[0].label);
        const r = await G.run({ uid, task: 'transcribe', wait: true, onWait: waiting(c), confirmed, only: gem.map((m) => m.key), parts: [part], maxOut: 50000, timeout: 1500000,
          prompt: P.transcribe + (from ? `\nThe part up to [${from.label}] is already transcribed. Continue from [${from.label}] to the end, with timestamps counted from the start of the recording.` : '') });
        const before = lastStamp(text); text += (text ? '\n' : '') + r.text; incomplete = r.truncated;
        if (!r.truncated) break;
        const after = lastStamp(text); if (!after || (before && after.sec <= before.sec)) break;
      }
      return { text, incomplete };
    } catch (e) { if (e.code === 'confirm') throw e; failure = e; c.log('Gemini did not transcribe this: ' + e.message); }
  }
  if (whisperOk) {
    c.log('Transcribing with Whisper');
    const r = await G.transcribeAudio(uid, buf, mime, name);
    if (r) {
      const f = (x) => [Math.floor(x / 3600), Math.floor(x / 60) % 60, Math.floor(x % 60)].map((v) => String(v).padStart(2, '0')).join(':');
      return { text: r.segments.map((g) => `[${f(g.start)}] ${g.text.trim()}`).join('\n') };
    }
  }
  if (failure) throw failure;
  throw Object.assign(new Error(mkv ? 'MKV files cannot be read by the AI providers. Convert the video to MP4 and upload it again.' : youtube ? 'YouTube links need a Gemini key (free tier works). Add it in AI settings.' : `${video ? 'Video' : 'Audio'} needs a Gemini key (free tier works), or a Groq key for ${video ? 'MP4 and WebM ' : ''}files up to 25 MB. Add one in AI settings, or try again later if your free limit is used up.`), { code: 'no_provider' });
}
async function processDoc(job, c) {
  const doc = db.prepare('SELECT * FROM documents WHERE id=?').get(job.ref_id);
  if (!doc) return { skipped: true };
  db.prepare("UPDATE documents SET status='processing', error=NULL, updated=? WHERE id=?").run(now(), doc.id);
  const uid = doc.user_id; const { confirmed } = J(job.payload, {});
  let units = [], pages = 0, meta = J(doc.meta, {}); for (const k of ['ocrMissing', 'ocrError', 'needsConfirm', 'incomplete']) delete meta[k];
  let buf = doc.path ? fs.readFileSync(doc.path) : null;
  if (doc.kind === 'web') {
    c.log('Fetching ' + doc.url);
    const w = await X.website(doc.url);
    if (w.pdfBuffer) { buf = w.pdfBuffer; doc.kind = 'pdf'; const p = doc.path || require('path').join(require('./db').DATA, 'files', doc.id + '.pdf'); fs.writeFileSync(p, buf); db.prepare("UPDATE documents SET kind='pdf', path=?, mime='application/pdf' WHERE id=?").run(p, doc.id); }
    else { units = w.units; pages = w.pages; if (w.title) db.prepare('UPDATE documents SET name=? WHERE id=?').run(w.title, doc.id); }
  }
  if (doc.kind === 'pdf') {
    c.log('Extracting text from PDF');
    const r = await X.pdf(buf, c.progress);
    units = r.units; pages = r.pages;
    if (r.sparse.length) {
      c.log(`${r.sparse.length} page(s) look scanned or are mostly images`);
      const o = await ocrPdfPages(uid, doc.id, buf, r.sparse, c, confirmed);
      for (const u of units) if (o.text[u.ref.page]) u.text = (u.text.trim() ? u.text + '\n[Read from the page image] ' : '') + o.text[u.ref.page];
      meta.ocr = Object.keys(o.text).length;
      if (o.error) {
        c.log('Some scanned pages were not read: ' + o.error.message);
        if (!units.some((u) => u.text.trim())) throw o.error;
        meta.ocrMissing = r.sparse.length - meta.ocr; meta.ocrError = o.error.message;
        if (o.error.code === 'confirm') meta.needsConfirm = o.error.message;
      }
    }
  } else if (doc.kind === 'pptx') {
    const r = await X.pptx(buf); units = r.units; pages = r.pages;
    if (r.images.length) {
      try {
        for (let i = 0; i < r.images.length; i += 5) {
          const b = r.images.slice(i, i + 5);
          c.log(`Reading images on slides ${b.map((x) => x.slide).join(', ')}`);
          const res = await G.run({ uid, task: 'ocr', wait: true, onWait: waiting(c), confirmed, prompt: P.ocr('image', `${b.length} images from slides ${b.map((x) => x.slide).join(', ')} (one image per slide number, in order)`).replace('[Page n]', '[Page n] (use the slide number)'), parts: b.map((x) => ({ mime: x.mime, data: x.data.toString('base64') })), maxOut: 8000 });
          const parts = res.text.split(/\[Page\s+(\d+)\]/i);
          for (let k = 1; k < parts.length; k += 2) { const u = units.find((x) => x.ref.slide === +parts[k]); if (u) u.text += '\n[Image transcription] ' + parts[k + 1].trim(); }
        }
      } catch (e) { c.log('Slide images were not read: ' + e.message); }
    }
  } else if (doc.kind === 'docx') ({ units, pages } = await X.docx(buf));
  else if (doc.kind === 'epub') ({ units, pages } = await X.epub(buf));
  else if (doc.kind === 'xlsx') ({ units, pages } = await X.xlsx(buf));
  else if (doc.kind === 'text') ({ units, pages } = X.text(buf, doc.name));
  else if (doc.kind === 'image') {
    c.log('Reading the image with AI');
    const r = await G.run({ uid, task: 'ocr', minOut: 700, wait: true, onWait: waiting(c), confirmed, prompt: P.ocr('image', '1 image').replace('Mark each image as [Page n] using the numbers given.', ''), parts: [{ mime: doc.mime, data: buf.toString('base64') }], maxOut: 6000 });
    units = [{ loc: 'image', ref: {}, text: r.text }]; pages = 1;
  } else if (doc.kind === 'audio' || doc.kind === 'video' || doc.kind === 'youtube') {
    const t = await transcribeMedia(uid, buf, doc.mime || 'video/mp4', doc.name, c, doc.kind === 'youtube' ? doc.url : null, confirmed);
    if (t.incomplete) { meta.incomplete = true; c.log('The end of the recording may be missing: it is longer than the model can transcribe.'); }
    units = X.parseTranscript(t.text); pages = units.length; meta.transcript = true;
  }
  const chunks = core.toChunks(units);
  if (!chunks.length) throw Object.assign(new Error('No readable text was found in this file.'), { code: 'empty' });
  c.log(`Indexing ${chunks.length} chunks`);
  const ins = db.prepare('INSERT INTO chunks(doc_id,user_id,ord,loc,ref,text) VALUES(?,?,?,?,?,?)');
  db.transaction(() => { db.prepare('DELETE FROM chunks WHERE doc_id=?').run(doc.id); chunks.forEach((ch, i) => ins.run(doc.id, uid, i, ch.loc, JSON.stringify(ch.ref || {}), ch.text)); })();
  meta.words = chunks.reduce((a, ch) => a + ch.text.split(/\s+/).length, 0);
  db.prepare("UPDATE documents SET status='ready', progress=1, units=?, meta=?, updated=? WHERE id=?").run(pages, JSON.stringify(meta), now(), doc.id);
  return { chunks: chunks.length };
}

// ---------- course generation ----------
// Lines printed on most pages (author, course name, page number) say nothing new, so they are not sent to the AI.
function lean(rows) {
  const key = (l) => l.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim(); const seen = {}, pages = {};
  for (const r of rows) { pages[r.doc_id] = (pages[r.doc_id] || 0) + 1; for (const k of new Set(r.text.split('\n').map(key))) if (k.length > 3) seen[r.doc_id + k] = (seen[r.doc_id + k] || 0) + 1; }
  // Only the first and last lines of a page can be a header or a footer; repeated lines in the middle may be content.
  const edge = (i, n) => i < 2 || i >= n - 2;
  return rows.map((r) => ({ ...r, text: r.text.trim().split('\n').filter((l, i, all) => pages[r.doc_id] < 8 || !edge(i, all.length) || !(seen[r.doc_id + key(l)] > pages[r.doc_id] * 0.5)).join(' ').replace(/\s+/g, ' ').trim() })).filter((r) => r.text);
}
// Fit a list of texts into a number of characters by shortening the long ones, so every part stays represented.
function evenly(list, chars) {
  if (list.reduce((a, t) => a + t.length + 1, 0) <= chars) return list.join('\n');
  let lo = 0, hi = chars; while (hi - lo > 1) { const mid = (lo + hi) >> 1; list.reduce((a, t) => a + Math.min(t.length, mid) + 1, 0) <= chars ? lo = mid : hi = mid; }
  return lo < 1 ? '' : list.map((t) => t.slice(0, lo)).join('\n');
}
const arr = (x) => (Array.isArray(x) ? x : x ? [x] : []).map(String);
// The map of the sources in as much detail as fits: definitions and formulas are dropped before topics are.
function digestText(secs, chars) {
  const names = [...new Set(secs.map((x) => x.file))]; const list = (f) => names.map((n, i) => `## F${i + 1}: ${n}\n` + secs.filter((x) => x.file === n).map(f).join('\n')).join('\n');
  const forms = [
    (x) => `- ${x.title} (${x.where}): concepts ${arr(x.concepts).join(', ')}; definitions ${arr(x.definitions).join('; ')}; formulas ${arr(x.formulas).join('; ')}; assumes ${arr(x.assumes).join(', ')}`,
    (x) => `- ${x.title} (${x.where}): ${arr(x.concepts).join(', ')}; formulas ${arr(x.formulas).slice(0, 2).join('; ')}`,
    (x) => `- ${x.title} (${x.where}): ${arr(x.concepts).slice(0, 5).join(', ')}`,
    (x) => `- ${x.title} (${x.where})`
  ];
  for (const f of forms) { const t = list(f); if (t.length <= chars) return t; }
  return evenly(list(forms[3]).split('\n'), chars);
}
// Pages named in text like "F2 p. 12-18; F3 p.4" as a set of "file:page".
function pagesIn(text) {
  const out = new Set();
  for (const seg of String(text || '').split(/(?=\bF\d+\b)/)) {
    const f = seg.match(/^F(\d+)\b/)?.[1]; if (!f) continue;
    for (const m of seg.replace(/^F\d+/, '').matchAll(/(\d+)(?:\s*[-\u2010-\u2015]\s*(?:[a-z]+\.?\s*)?(\d+))?/gi)) for (let p = +m[1]; p <= Math.min(+(m[2] || m[1]), +m[1] + 400); p++) out.add(f + ':' + p);
  }
  return out;
}
// Parts of the sources that the roadmap skipped (less than a third of their pages belongs to a lesson).
function uncovered(secs, files, lessons) {
  const have = new Set(lessons.flatMap((l) => [...pagesIn(l.where)]));
  return secs.map((x) => ({ ...x, where: `F${files.indexOf(x.file) + 1} ${x.where}` })).filter((x) => { const p = [...pagesIn(x.where)]; return p.length && p.filter((k) => have.has(k)).length < p.length / 3; });
}
// Models like to skip chapters when they design a course from a long list, so the gaps are found here and sent back once.
async function repairOutline(modules, secs, ask, c, level) {
  const files = [...new Set(secs.map((x) => x.file))]; const all = () => modules.flatMap((m) => m.lessons);
  all().forEach((l, i) => { l.ref = 'l' + (i + 1); }); const missing = uncovered(secs, files, all()); if (!missing.length) return;
  c.log(`Checking the plan against the sources: ${missing.length} part(s) not covered yet`);
  let d; try {
    d = (await G.runJSON({ ...ask, task: 'outline', effort: 'low', minOut: 1800, maxOut: 6000, timeout: 240000, build: ({ chars }) => ({ prompt: P.gaps({ level, lessons: modules.map((m) => `# ${m.title}\n` + m.lessons.map((l) => `${l.ref}: ${l.title} (${l.where || 'no source'})`).join('\n')).join('\n'), missing: evenly(missing.map((x) => `- ${x.title} (${x.where}): ${arr(x.concepts).slice(0, 5).join(', ')}`), Math.max(chars, 1500)) }) }) })).data;
  } catch (e) { if (e.code === 'confirm') throw e; c.log('The check was skipped: ' + e.message); return; }
  for (const x of Array.isArray(d.extend) ? d.extend : []) { const l = all().find((y) => y.ref === x?.lesson); if (l && x.where) { l.where = [l.where, x.where].filter(Boolean).join('; '); l.keywords = [...new Set([...arr(l.keywords), ...arr(x.keywords)])].slice(0, 12); } }
  const last = {}; // new lessons after the same place keep their order
  for (const x of Array.isArray(d.add) ? d.add : []) {
    if (!x?.title) continue; const at = last[x.after] || all().find((y) => y.ref === x.after); const m = modules.find((y) => y.lessons.includes(at)) || modules[modules.length - 1];
    const l = { kind: 'core', from_sources: true, ...x }; m.lessons.splice(at ? m.lessons.indexOf(at) + 1 : m.lessons.length, 0, l); last[x.after] = l;
  }
}
// Read the sources part by part. Each part is as big as the model that answers allows, and is kept, so a
// stopped job continues where it was.
async function mapSources(rows, ask, c) {
  const pieces = lean(rows).flatMap((r) => { const out = []; for (let i = 0; i < r.text.length; i += 2500) out.push({ ...r, text: r.text.slice(i, i + 2500) }); return out; });
  const sig = crypto.createHash('sha256').update(pieces.map((x) => x.name + x.loc + x.text).join('\n')).digest('hex').slice(0, 24);
  const total = pieces.reduce((a, x) => a + x.text.length, 0);
  G.confirmBulk({ uid: ask.uid, task: 'digest', inTok: total / 3, outTok: Math.ceil(total / 60000) * 3000, confirmed: ask.confirmed });
  c.log(`Large source: ${Math.round(total / 1000)}k characters. Mapping the structure part by part.`);
  const secs = [];
  for (let i = 0, part = 1; i < pieces.length; part++) {
    c.progress(0.05 + 0.6 * i / pieces.length, `Mapping the sources: ${Math.round(100 * i / pieces.length)}%`);
    const k = `digest:${sig}:${i}`; let got = J(cached(pieces[i].doc_id, k));
    if (!got) {
      const r = await G.runJSON({ ...ask, task: 'digest', minOut: 1800, maxOut: 8000, timeout: 280000, build: ({ chars, tight }) => {
        let end = i, text = '', file = null; const names = []; const max = Math.min(chars, 60000);
        while (end < pieces.length) { const x = pieces[end]; const t = `${x.name !== file ? `\n## File ${names.length + 1}: ${x.name}\n` : ''}[${x.loc}] ${x.text}\n`; if (text && text.length + t.length > max) break; text += t; if (file !== x.name) names.push(file = x.name); end++; }
        return { prompt: P.digest(text, true), end, names };
      } });
      got = { end: r.built.end, sections: arr2(r.data).map((x) => ({ ...x, file: r.built.names[(parseInt(String(x.file).replace(/\D/g, ''), 10) || 1) - 1] || r.built.names[0] })) }; keep(pieces[i].doc_id, k, JSON.stringify(got));
      c.log(`Part ${part}: ${pieces[i].name}, ${pieces[i].loc} to ${pieces[got.end - 1].name === pieces[i].name ? '' : pieces[got.end - 1].name + ', '}${pieces[got.end - 1].loc} (${r.label})`);
    }
    secs.push(...got.sections); i = got.end;
  }
  if (!secs.length) throw new Error('The AI did not find any structure in these sources.');
  return secs;
}
const arr2 = (d) => (Array.isArray(d) ? d : Array.isArray(d?.sections) ? d.sections : []).filter((x) => x && x.title);
async function buildCourse(job, c) {
  const p = J(job.payload, {}); const uid = job.user_id;
  const docs = (p.docIds || []).map((d) => db.prepare("SELECT id,name FROM documents WHERE id=? AND user_id=? AND status='ready'").get(d, uid)).filter(Boolean);
  const rows = docs.flatMap((d) => db.prepare('SELECT doc_id,loc,text FROM chunks WHERE doc_id=? ORDER BY ord').all(d.id).map((r) => ({ ...r, name: d.name })));
  const total = rows.reduce((a, r) => a + r.text.length, 0);
  const ask = { uid, wait: true, onWait: waiting(c), confirmed: p.confirmed };
  const tight = await G.isTight(uid, 'outline'); let secs = null;
  if (total > (tight ? 6000 : 70000)) secs = await mapSources(rows, ask, c);
  c.progress(0.7, 'Designing the course');
  const r = await G.runJSON({ ...ask, task: 'outline', effort: 'low', minOut: 3200, maxOut: 12000, timeout: 240000, build: ({ chars, tight: t }) => ({ prompt: P.outline({ level: p.level, style: p.style, goal: p.goal, topic: p.topic, tight: t, ...(secs ? { digest: digestText(secs, Math.min(chars, 120000)) } : { material: evenly(rows.map((x) => `[${x.name}, ${x.loc}]\n${x.text}`), chars) }) }) }) });
  const o = r.data; const files = secs && [...new Set(secs.map((x) => x.file))];
  // "F2 p. 12-18" is short for the AI and unclear for a reader, so the file name is put back here.
  const place = (w) => files ? String(w || '').replace(/[,;]\s*(?=F\d+\b)/g, '; ').replace(/\bF(\d+)\b:?/g, (all, k) => files[k - 1] ? files[k - 1] + ',' : all) : w || '';
  if (!o.modules?.length) throw new Error('The AI did not return a course outline.');
  o.modules = o.modules.map((m) => ({ ...m, lessons: (m.lessons || []).filter((l) => l?.title) })).filter((m) => m.lessons.length);
  if (secs) { c.progress(0.85, 'Checking the plan against the sources'); await repairOutline(o.modules, secs, ask, c, p.level); }
  let n = 0;
  const course = {
    title: String(o.title || p.topic || 'New course'), subject: o.subject || '', overview: o.overview || '', objectives: o.objectives || [], prerequisites: o.prerequisites || [], glossary: o.glossary || [],
    modules: o.modules.map((m) => ({ title: String(m.title || ''), lessons: (m.lessons || []).map((l) => ({ id: 'l' + (++n), title: String(l.title || 'Lesson'), goal: l.goal || '', kind: l.kind || 'core', from_sources: !!l.from_sources && docs.length > 0, where: place(l.where), keywords: l.keywords || [], concepts: l.concepts || [], prerequisites: l.prerequisites || [] })) })).filter((m) => m.lessons.length),
    docIds: docs.map((d) => d.id), level: p.level || 'zero', style: p.style || 'intuitive', goal: p.goal || '', topic: p.topic || '', model: r.label
  };
  const cid = id('c');
  db.prepare('INSERT INTO courses(id,user_id,data,created,updated) VALUES(?,?,?,?,?)').run(cid, uid, JSON.stringify(course), now(), now());
  return { courseId: cid };
}
// Small repairs of habits free models have: "(cite [S2])" for [S2], formulas in options without dollar signs.
function tidy(x, key) {
  if (Array.isArray(x)) return x.map((v) => tidy(v, key)); if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, ['latex', 'visual', 'calc', 'sym', 'cite'].includes(k) ? v : tidy(v, k)]));
  if (typeof x !== 'string') return x;
  const s = x.replace(/\s*\(calc: ?\{.*?\}\)(?=[\s.,;]|$)/g, '').replace(/\((?:cite |see )?(\[?S\d+\]?(?:, ?\[?S\d+\]?)*)\)/g, (_, list) => list.match(/S\d+/g).map((k) => `[${k}]`).join(' ')).trim();
  return key === 'options' && /\\[a-zA-Z]+/.test(s) && !/\$|\\\(/.test(s) ? `$${s}$` : s;
}
const allLessons = (c) => c.modules.flatMap((m) => m.lessons);
// Models sometimes write a question with no correct option, or with two. Each question is solved once more without
// seeing the marked answer, and is kept only if both agree. If the check itself fails, the lesson says so.
async function vetChecks(qs, ask, c) {
  const list = (Array.isArray(qs) ? qs : []).filter((x) => x?.q && Array.isArray(x.options) && x.options.length > 1 && Number.isInteger(x.answer) && x.options[x.answer] !== undefined);
  if (!list.length) return { check: [] };
  let got; try { got = (await G.runJSON({ ...ask, minOut: 1200, maxOut: 3000, prompt: P.solve(list) })).data?.answers; } catch (e) { if (e.code === 'confirm') throw e; }
  if (!Array.isArray(got)) { c.log('The questions could not be double-checked.'); return { check: list, unchecked: true }; }
  const good = list.filter((x, i) => { const a = got.find((y) => +y?.n === i + 1)?.correct; return Array.isArray(a) && a.length === 1 && +a[0] === x.answer; });
  if (good.length < list.length) c.log(`${list.length - good.length} question(s) removed: a second solution did not confirm the answer`);
  return { check: good };
}
async function genLesson(job, c) {
  const p = J(job.payload, {}); const uid = job.user_id;
  const row = db.prepare('SELECT data FROM courses WHERE id=? AND user_id=?').get(p.courseId, uid);
  if (!row) throw Object.assign(new Error('Course not found.'), { code: 'gone' });
  const course = J(row.data); const ls = allLessons(course); const i = ls.findIndex((l) => l.id === p.lessonId); const l = ls[i];
  if (!l) throw Object.assign(new Error('Lesson not found.'), { code: 'gone' });
  c.progress(0.1, 'Finding the relevant parts of your sources');
  const hits = course.docIds?.length ? core.search(uid, [l.title, l.goal, ...(l.keywords || []), ...(l.concepts || [])].join(' '), { docIds: course.docIds, limit: 8 }) : [];
  const s = G.settings(uid);
  c.progress(0.25, 'Writing the lesson');
  const ask = { uid, task: 'lesson', wait: true, onWait: waiting(c), confirmed: p.confirmed, timeout: 300000 };
  const info = { course, lesson: l, before: ls.slice(0, i).map((x) => x.title).join('; '), after: ls.slice(i + 1, i + 5).map((x) => x.title).join('; '), level: p.level || course.level || s.teaching.level, style: p.style || course.style || s.teaching.style };
  const build = (extra) => ({ chars, tight }) => { const sb = core.sourceBlock(tight ? lean(hits) : hits, Math.min(chars, 16000), tight ? 400 : 800); return { prompt: P.lesson({ ...info, ...extra, tight, sources: sb.text }), sources: sb.sources }; };
  let data, sources, label;
  if (await G.isTight(uid, 'lesson')) {
    // A small free limit cannot hold a whole lesson, so it is written in two halves. The first half is kept for a retry.
    let one = p.part1;
    if (!one) {
      const r = await G.runJSON({ ...ask, minOut: 2600, maxOut: 6000, build: build({ part: 1 }) });
      one = { data: r.data, sources: r.built.sources, label: r.label };
      db.prepare('UPDATE jobs SET payload=? WHERE id=?').run(JSON.stringify({ ...p, part1: one }), job.id);
    }
    c.progress(0.6, 'Writing the examples and questions');
    const done = [...arr(one.data.steps?.map((x) => x.title)), ...(one.data.formulas || []).map((f) => `${f.name}: $${f.latex}$`)].join('; ').slice(0, 1200);
    // Same sources in the same order, so [S1] means the same thing in both halves.
    const r = await G.runJSON({ ...ask, minOut: 2600, maxOut: 6000, build: build({ part: 2, done }) });
    data = { ...one.data, ...r.data, title: l.title };
    sources = one.sources.length >= r.built.sources.length ? one.sources : r.built.sources; label = one.label === r.label ? r.label : `${one.label} and ${r.label}`;
  } else {
    const r = await G.runJSON({ ...ask, maxOut: 14000, build: build({}) });
    data = r.data; sources = r.built.sources; label = r.label;
  }
  c.progress(0.85, 'Double-checking the questions');
  Object.assign(data, await vetChecks(data.check, ask, c));
  const lesson = { ...tidy(data), sources, model: label, level: p.level || course.level, style: p.style || course.style, created: now() };
  db.prepare('INSERT INTO lessons(course_id,lesson_id,user_id,data,updated) VALUES(?,?,?,?,?) ON CONFLICT(course_id,lesson_id) DO UPDATE SET data=excluded.data, updated=excluded.updated').run(p.courseId, p.lessonId, uid, JSON.stringify(lesson), now());
  return { courseId: p.courseId, lessonId: p.lessonId };
}

const HANDLERS = { process_doc: processDoc, build_course: buildCourse, gen_lesson: genLesson };
let running = 0; const MAX = +(process.env.LUMEN_WORKERS || 2);
async function tick() {
  while (running < MAX) {
    const job = db.prepare("SELECT * FROM jobs WHERE status='queued' AND run_after<=? ORDER BY created LIMIT 1").get(now());
    if (!job) return;
    if (db.prepare("UPDATE jobs SET status='running', attempts=attempts+1, updated=? WHERE id=? AND status='queued'").run(now(), job.id).changes !== 1) continue;
    running++;
    const c = ctx(job);
    (async () => {
      try {
        const result = await HANDLERS[job.type](job, c);
        db.prepare("UPDATE jobs SET status='done', progress=1, result=?, error=NULL, message='Done', updated=? WHERE id=?").run(JSON.stringify(result || {}), now(), job.id);
      } catch (e) {
        const attempts = job.attempts + 1;
        const final = ['no_provider', 'empty', 'gone', 'confirm'].includes(e.code) || e.status === 415 || attempts >= 3 || /not allowed|not supported|private network|Only http/.test(e.message);
        c.log(e.code === 'confirm' ? 'Waiting for your confirmation' : 'Error: ' + e.message);
        db.prepare('UPDATE jobs SET status=?, error=?, result=?, run_after=?, updated=? WHERE id=?').run(final ? 'failed' : 'queued', e.message, JSON.stringify({ code: e.code, estimate: e.estimate }), now() + 5000 * 2 ** attempts, now(), job.id);
        if (final && job.type === 'process_doc') db.prepare("UPDATE documents SET status='failed', error=?, meta=json_set(COALESCE(meta,'{}'),'$.needsConfirm',?), updated=? WHERE id=?").run(e.message, e.code === 'confirm' ? e.message : null, now(), job.ref_id);
      } finally { running--; }
    })();
  }
}
let timer = null;
function start() {
  db.prepare("UPDATE jobs SET status='queued', message='Resumed after restart' WHERE status='running'").run();
  timer = setInterval(() => tick().catch((e) => console.error('job loop', e)), 800);
}
const stop = () => clearInterval(timer);
module.exports = { tidy, pagesIn, uncovered, evenly, lean, digestText, enqueue, start, stop, tick, allLessons };
