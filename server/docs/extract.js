// Document extraction. Each extractor returns units: [{ loc: 'p. 12', ref: { page: 12 }, text }]
// so every chunk keeps a reference back to the original (page, slide, chapter, sheet, timestamp).
const { fetchPublic } = require('./fetch-public');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const KINDS = {
  pdf: ['.pdf'], pptx: ['.pptx'], docx: ['.docx'], epub: ['.epub'], xlsx: ['.xlsx'],
  text: ['.txt', '.md', '.markdown', '.csv', '.tex', '.json', '.py', '.r', '.sql'],
  image: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
  audio: ['.mp3', '.wav', '.m4a', '.ogg', '.flac'],
  video: ['.mp4', '.mov', '.webm', '.mkv']
};
const MIME = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/m4a', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.mp4': 'video/mp4', '.mov': 'video/mov', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.epub': 'application/epub+zip', '.csv': 'text/csv', '.md': 'text/markdown', '.txt': 'text/plain' };
function kindOf(name) {
  const ext = path.extname(name).toLowerCase();
  for (const [k, list] of Object.entries(KINDS)) if (list.includes(ext)) return { kind: k, ext, mime: MIME[ext] || 'text/plain' };
  if (['.ppt', '.doc', '.xls', '.key', '.pages'].includes(ext)) throw Object.assign(new Error(`${name}: old ${ext} files cannot be read. Save it as PDF, .pptx, .docx or .xlsx and upload again.`), { status: 415 });
  throw Object.assign(new Error(`${name}: this file type is not supported. Supported: PDF, PPTX, DOCX, EPUB, XLSX, CSV, TXT, Markdown, images, audio and video.`), { status: 415 });
}
// Check the first bytes so a renamed file cannot pass as another type.
function validate(buf, kind, ext) {
  const h = buf.subarray(0, 16);
  const s = h.toString('latin1');
  const ok = {
    pdf: () => s.startsWith('%PDF'),
    pptx: () => s.startsWith('PK'), docx: () => s.startsWith('PK'), epub: () => s.startsWith('PK'), xlsx: () => s.startsWith('PK'),
    image: () => s.startsWith('\x89PNG') || (h[0] === 0xff && h[1] === 0xd8) || s.startsWith('GIF8') || (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP'),
    audio: () => s.startsWith('ID3') || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0) || (s.startsWith('RIFF') && s.slice(8, 12) === 'WAVE') || s.slice(4, 8) === 'ftyp' || s.startsWith('OggS') || s.startsWith('fLaC'),
    video: () => s.slice(4, 8) === 'ftyp' || (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3),
    text: () => !buf.subarray(0, 4096).includes(0)
  }[kind];
  if (ok && !ok()) throw Object.assign(new Error(`The file content does not match its ${ext} extension.`), { status: 415 });
}

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const xmlParas = (x, p) => x.split(`</${p}>`).map((part) => [...part.matchAll(/<(?:a|m|w):t(?:\s[^>]*)?>([^<]*)<\/(?:a|m|w):t>/g)].map((m) => decode(m[1])).join('')).filter((t) => t.trim());
const num = (k) => +((k.match(/(\d+)\.xml$/) || [0, 0])[1]);
const html2text = (h) => decode(String(h).replace(/<(script|style|nav|footer|header|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote)>/gi, '\n').replace(/<h([1-6])[^>]*>/gi, '\n\n## ').replace(/<li[^>]*>/gi, '\n- ').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();

async function pdf(buf, onProgress) {
  const pdfjs = require('pdfjs-dist/legacy/build/pdf.js');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const units = []; const sparse = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let t = '', y = null;
    for (const it of tc.items) { if (y !== null && Math.abs(it.transform[5] - y) > 2) t += '\n'; else if (t && !/\s$/.test(t)) t += ' '; t += it.str; y = it.transform[5]; }
    if (t.replace(/\s/g, '').length < 25) sparse.push(p);
    units.push({ loc: `p. ${p}`, ref: { page: p }, text: t });
    page.cleanup();
    if (p % 10 === 0) onProgress?.(p / doc.numPages, `Read page ${p} of ${doc.numPages}`);
  }
  await doc.destroy();
  return { units, pages: units.length, sparse };
}
// Copies some pages of a PDF into a new small PDF (for OCR of scanned pages only). The source is parsed once.
async function pdfSplitter(buf) {
  const { PDFDocument } = require('pdf-lib');
  const src = await PDFDocument.load(buf, { ignoreEncryption: true });
  return async (pages) => {
    const out = await PDFDocument.create();
    (await out.copyPages(src, pages.map((p) => p - 1))).forEach((p) => out.addPage(p));
    return Buffer.from(await out.save());
  };
}
async function pptx(buf) {
  const z = await JSZip.loadAsync(buf);
  const slides = Object.keys(z.files).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => num(a) - num(b));
  const units = []; const imagesForSparse = [];
  for (const k of slides) {
    const n = num(k);
    const text = xmlParas(await z.file(k).async('string'), 'a:p').join('\n');
    let notes = '';
    const rel = z.file(`ppt/slides/_rels/slide${n}.xml.rels`);
    if (rel) {
      const r = await rel.async('string');
      const nm = r.match(/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/);
      if (nm && z.file('ppt/notesSlides/' + nm[1])) notes = xmlParas(await z.file('ppt/notesSlides/' + nm[1]).async('string'), 'a:p').filter((t) => !/^\d+$/.test(t.trim())).join('\n');
      if (text.replace(/\s/g, '').length < 40) {
        for (const im of r.matchAll(/Target="\.\.\/media\/([^"]+\.(?:png|jpe?g))"/gi)) { const f = z.file('ppt/media/' + im[1]); if (f && imagesForSparse.length < 40) imagesForSparse.push({ slide: n, mime: /png$/i.test(im[1]) ? 'image/png' : 'image/jpeg', data: (await f.async('nodebuffer')) }); }
      }
    }
    units.push({ loc: `slide ${n}`, ref: { slide: n }, text: text + (notes ? '\n[Speaker notes] ' + notes : '') });
  }
  return { units, pages: slides.length, images: imagesForSparse.filter((i) => i.data.length > 12000) };
}
async function docx(buf) {
  const z = await JSZip.loadAsync(buf);
  const d = z.file('word/document.xml');
  if (!d) throw new Error('This does not look like a Word document.');
  const x = await d.async('string');
  const units = []; let cur = { loc: 'start', ref: { section: 'start' }, text: '' }; let sec = 0;
  for (const p of x.split('</w:p>')) {
    const t = [...p.matchAll(/<(?:w|m):t(?:\s[^>]*)?>([^<]*)<\/(?:w|m):t>/g)].map((m) => decode(m[1])).join('');
    if (!t.trim()) continue;
    if (/<w:pStyle w:val="(Heading|Title|berschrift|Заголовок)/i.test(p)) {
      if (cur.text.trim()) units.push(cur);
      sec++; cur = { loc: `section ${sec}: ${t.slice(0, 80)}`, ref: { section: sec, title: t.slice(0, 120) }, text: '## ' + t + '\n' };
    } else cur.text += t + '\n';
  }
  if (cur.text.trim()) units.push(cur);
  return { units, pages: units.length };
}
async function epub(buf) {
  const z = await JSZip.loadAsync(buf);
  const c = await z.file('META-INF/container.xml').async('string');
  const opfPath = c.match(/full-path="([^"]+)"/)[1];
  const base = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opf = await z.file(opfPath).async('string');
  const items = {};
  for (const m of opf.matchAll(/<item\b[^>]*>/g)) { const id = m[0].match(/id="([^"]+)"/)?.[1]; const href = m[0].match(/href="([^"]+)"/)?.[1]; if (id && href) items[id] = decodeURIComponent(href); }
  const spine = [...opf.matchAll(/<itemref\b[^>]*idref="([^"]+)"/g)].map((m) => items[m[1]]).filter(Boolean);
  const units = []; let ch = 0;
  for (const href of spine) {
    const f = z.file(base + href); if (!f) continue;
    const h = await f.async('string');
    const text = html2text(h.replace(/^[\s\S]*?<body[^>]*>/i, ''));
    if (text.replace(/\s/g, '').length < 80) continue;
    ch++;
    const title = decode((h.match(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/i)?.[1] || h.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, '').trim()).slice(0, 80);
    units.push({ loc: `chapter ${ch}${title ? ': ' + title : ''}`, ref: { chapter: ch, title }, text });
  }
  return { units, pages: units.length };
}
async function xlsx(buf) {
  const z = await JSZip.loadAsync(buf);
  const ss = z.file('xl/sharedStrings.xml') ? [...(await z.file('xl/sharedStrings.xml').async('string')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((t) => decode(t[1])).join('')) : [];
  const wb = await z.file('xl/workbook.xml').async('string');
  const names = [...wb.matchAll(/<sheet\b[^>]*name="([^"]+)"/g)].map((m) => decode(m[1]));
  const sheets = Object.keys(z.files).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort((a, b) => num(a) - num(b));
  const units = [];
  for (let i = 0; i < sheets.length; i++) {
    const x = await z.file(sheets[i]).async('string');
    const rows = [...x.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].slice(0, 2000).map((r) => [...r[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)].map((c) => { const v = c[2].match(/<v>([^<]*)<\/v>/)?.[1] ?? c[2].match(/<t[^>]*>([^<]*)<\/t>/)?.[1] ?? ''; return /t="s"/.test(c[1]) ? ss[+v] ?? '' : decode(v); }).map((v) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v).join(','));
    units.push({ loc: `sheet ${names[i] || i + 1}`, ref: { sheet: names[i] || String(i + 1) }, text: rows.join('\n') });
  }
  return { units, pages: units.length };
}
function text(buf, name) {
  const t = buf.toString('utf8');
  if (/\.md$|\.markdown$/i.test(name)) {
    const units = []; let cur = { loc: 'start', ref: { section: 0 }, text: '' }; let n = 0;
    for (const line of t.split('\n')) { if (/^#{1,3}\s/.test(line)) { if (cur.text.trim()) units.push(cur); n++; cur = { loc: `section ${n}: ${line.replace(/^#+\s*/, '').slice(0, 80)}`, ref: { section: n }, text: '' }; } cur.text += line + '\n'; }
    if (cur.text.trim()) units.push(cur);
    return { units, pages: units.length };
  }
  const units = []; const size = 6000; let i = 0, part = 1;
  while (i < t.length) { let j = Math.min(t.length, i + size); if (j < t.length) { const k = t.lastIndexOf('\n', j); if (k > i + size / 2) j = k; } units.push({ loc: `part ${part}`, ref: { part }, text: t.slice(i, j) }); i = j; part++; }
  return { units, pages: units.length };
}
async function website(url, opts) {
  const r = await fetchPublic(url, opts);
  if (r.status !== 200) throw new Error(`The page answered with status ${r.status}.`);
  if (/pdf/.test(r.type) || r.body.subarray(0, 5).toString() === '%PDF-') return { pdfBuffer: r.body };
  const charset = r.type.match(/charset=["']?([\w-]+)/i)?.[1] || r.body.subarray(0, 2048).toString('latin1').match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
  let h; try { h = new TextDecoder(charset).decode(r.body); } catch { h = r.body.toString('utf8'); }
  const title = decode((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || url).trim()).slice(0, 140);
  const body = h.match(/<(article|main)\b[\s\S]*<\/\1>/i)?.[0] || h;
  const txt = html2text(body);
  if (txt.length < 200) throw new Error('The page has almost no readable text (it may need JavaScript or a login). Paste the text instead.');
  const units = []; let n = 0;
  for (const sec of txt.split(/\n(?=## )/)) { n++; units.push({ loc: `section ${n}: ${sec.replace(/^## /, '').split('\n')[0].slice(0, 70)}`, ref: { section: n, url }, text: sec }); }
  return { title, units, pages: units.length };
}
// Transcript lines like "[01:02:03] text" or "[12:05] text" -> units of about 90 seconds
function parseTranscript(t) {
  const lines = String(t).split('\n'); const units = []; let cur = null;
  const sec = (s) => s.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
  const fmt = (s) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s % 60)].map((x) => String(x).padStart(2, '0')).join(':');
  for (const l of lines) {
    const m = l.match(/^\s*\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(.*)$/);
    if (m) { const s = sec(m[1]); if (!cur || s - cur.ref.t >= 90) { if (cur) units.push(cur); cur = { loc: fmt(s), ref: { t: s }, text: '' }; } cur.text += `[${fmt(s)}] ${m[2]}\n`; }
    else if (cur && l.trim()) cur.text += l + '\n';
    else if (!cur && l.trim()) { cur = { loc: '00:00:00', ref: { t: 0 }, text: l + '\n' }; }
  }
  if (cur) units.push(cur);
  return units;
}
module.exports = { kindOf, validate, pdf, pdfSplitter, pptx, docx, epub, xlsx, text, website, parseTranscript, MIME, html2text };
