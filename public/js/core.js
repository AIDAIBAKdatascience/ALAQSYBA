// Shared client helpers: API calls, rendering of AI text with math, citations, interactive graphs, questions.
'use strict';
window.L = window.L || {};
(() => {
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const rid = () => Math.random().toString(36).slice(2, 10);
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtSize = (b) => b == null ? '' : b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
function toast(m, ms = 4000) { const t = h('<div class="toast" role="status"></div>'); t.textContent = m; document.body.append(t); setTimeout(() => t.remove(), ms); }
function ask(msg, ok = 'Continue', danger) { return new Promise((res) => { const m = h(`<div class="modal"><div class="panel"><p></p><div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn gh" data-v="0">Cancel</button><button class="btn ${danger ? 'danger' : ''}" data-v="1">${esc(ok)}</button></div></div></div>`); $('p', m).textContent = msg; m.onclick = (e) => { const b = e.target.closest('button'); if (b || e.target === m) { m.remove(); res(b?.dataset.v === '1'); } }; document.body.append(m); $('[data-v="1"]', m).focus(); }); }
const spinner = (t) => `<div class="row mut" style="padding:18px 0"><div class="spin"></div><span>${esc(t)}</span></div>`;
// Illustrations: [width, height, text for screen readers]. The files are public/img/<name>.webp and <name>@2x.webp.
const PICS = {
  home: [240, 236, 'Illustration: a student with headphones and a backpack next to a Siamese cat'], welcome: [220, 595, 'Illustration: a student in a patchwork cardigan with headphones and a bag'],
  book: [150, 105, 'Illustration: hands holding an open book'], pen: [130, 103, 'Illustration: a hand writing with a pen'], think: [120, 156, 'Illustration: the student thinking, hand at the chin'], happy: [120, 141, 'Illustration: the student laughing happily'],
  'cat-sleep': [150, 81, 'Illustration: a sleeping Siamese cat'], 'cat-walk': [150, 123, 'Illustration: a walking Siamese cat']
};
const pic = (k) => { const [w, hh, alt] = PICS[k]; return `<img class="pic" src="/img/${k}.webp" srcset="/img/${k}.webp 1x, /img/${k}@2x.webp 2x" width="${w}" height="${hh}" alt="${alt}" loading="lazy" decoding="async">`; };

// ---------- API ----------
async function api(path, opt = {}) {
  const isForm = opt.body instanceof FormData;
  let r;
  try { r = await fetch('/api' + path, { method: opt.method || (opt.body ? 'POST' : 'GET'), headers: opt.body && !isForm ? { 'content-type': 'application/json' } : {}, body: isForm ? opt.body : opt.body ? JSON.stringify(opt.body) : undefined }); }
  catch { throw new Error('The ALAQSYBA server is not reachable. Is it running?'); }
  let j = null; try { j = await r.json(); } catch {}
  if (r.status === 401 && !opt.public) { L.showAuth?.(); throw Object.assign(new Error('Sign in first.'), { code: 'auth' }); }
  if (r.status === 402 && j?.code === 'confirm') {
    if (await ask(`${j.error} Your budget settings ask for confirmation above this amount. Continue?`, 'Continue')) return api(path, { ...opt, body: { ...(opt.body || {}), confirmed: true } });
    throw Object.assign(new Error('Cancelled.'), { code: 'cancelled' });
  }
  if (!r.ok) throw Object.assign(new Error(j?.error || `Request failed (${r.status}).`), { code: j?.code, status: r.status, fallbacks: j?.fallbacks });
  return j;
}
async function waitJob(id, onUpdate, signal) {
  for (;;) {
    const j = await api('/jobs/' + id);
    onUpdate?.(j);
    if (j.status === 'done') return j;
    if (j.status === 'failed' && j.result?.code === 'confirm') {
      if (!await ask(`${j.error} Your budget settings ask for confirmation above this amount. Continue?`, 'Continue')) throw Object.assign(new Error('Cancelled.'), { code: 'cancelled' });
      await api(`/jobs/${id}/retry`, { body: { confirmed: true } }); continue;
    }
    if (j.status === 'failed') throw Object.assign(new Error(j.error || 'The job failed.'), { job: j, code: j.result?.code });
    if (signal?.()) return null;
    await sleep(1200);
  }
}
const errBox = (e, retry) => { const el = h(`<div class="err"><p style="margin:0">${esc(e.message)}</p>${e.code === 'no_provider' ? '<p class="sm" style="margin:6px 0 0"><a href="#settings-ai">Open AI settings</a></p>' : ''}${retry ? '<button class="btn sm gh" style="margin-top:8px">Try again</button>' : ''}</div>`); if (retry) $('button', el).onclick = retry; return el; };

// ---------- text and math ----------
const MAC = { '\\R': '\\mathbb{R}', '\\N': '\\mathbb{N}', '\\Z': '\\mathbb{Z}', '\\E': '\\mathbb{E}' };
function tex(s, d) { if (!window.katex) return '<code>' + esc(s) + '</code>'; try { return katex.renderToString(String(s), { displayMode: !!d, throwOnError: false, strict: 'ignore', trust: false, macros: { ...MAC } }); } catch { return '<code>' + esc(s) + '</code>'; } }
// Markdown-lite with math. All text is escaped first; only our own tags are added. [S1] becomes a citation chip.
function md(src, inline) {
  if (src == null) return '';
  let s = String(src).replace(/\\n(?![a-z])/g, '\n');
  const M = []; const put = (x) => '\u0000' + (M.push(x) - 1) + '\u0000';
  s = s.replace(/```(\w*)\n?([\s\S]*?)```/g, (m, l, c) => put('<pre><code>' + esc(c) + '</code></pre>'));
  s = s.replace(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g, (m, a, b) => put('<div class="mdisp">' + tex(a ?? b, true) + '</div>'));
  s = s.replace(/\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g, (m, a, b) => put(tex(a ?? b, false)));
  s = esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*\n]*?)\*(?=[\s.,;:!?)]|$)/gm, '$1<i>$2</i>')
    .replace(/\[S(\d{1,2})\]/g, '<button type="button" class="cite" data-s="$1">S$1</button>').replace(/\(added explanation\)/gi, '<span class="pill" title="Not found in your sources">added explanation</span>');
  const back = (x) => x.replace(/\u0000(\d+)\u0000/g, (m, i) => M[i]);
  if (inline) return back(s.replace(/\n+/g, ' '));
  let out = '', list = null, para = [];
  const flush = () => { if (para.length) { out += '<p>' + para.join(' ') + '</p>'; para = []; } }, endL = () => { if (list) { out += `</${list}>`; list = null; } };
  for (const l of s.split('\n')) {
    let m; const t = l.trim();
    if (!t) { flush(); endL(); continue; }
    if ((m = t.match(/^#{1,4}\s+(.*)/))) { flush(); endL(); out += '<h4>' + m[1] + '</h4>'; continue; }
    if ((m = t.match(/^[-*•]\s+(.*)/))) { flush(); if (list !== 'ul') { endL(); out += '<ul>'; list = 'ul'; } out += '<li>' + m[1] + '</li>'; continue; }
    if ((m = t.match(/^\d+[.)]\s+(.*)/))) { flush(); if (list !== 'ol') { endL(); out += '<ol>'; list = 'ol'; } out += '<li>' + m[1] + '</li>'; continue; }
    if (/^\u0000\d+\u0000$/.test(t) && /^<(div|pre)/.test(M[+t.slice(1, -1)])) { flush(); endL(); out += t; continue; }
    endL(); para.push(t);
  }
  flush(); endL(); return back(out);
}
const mdi = (s) => md(s, true);
// Source list under an answer; citation chips scroll to and flash the matching source.
const srcHref = (s) => `#reader-${s.docId}-${encodeURIComponent(s.loc)}`;
function sourcesEl(sources) {
  if (!sources?.length) return h('<div></div>');
  const el = h(`<details class="srcd"><summary class="sm">Sources used (${sources.length})</summary><div class="srcs">${sources.map((s) => `<a href="${srcHref(s)}" data-n="${s.n}"><b>S${s.n}</b>${esc(s.name)} · ${esc(s.loc)}<div class="mut xs">${esc(s.excerpt || '')}…</div></a>`).join('')}</div></details>`);
  return el;
}
function wireCites(root, sources) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('.cite'); if (!b) return;
    const s = sources?.find((x) => x.n === +b.dataset.s);
    if (s) location.hash = srcHref(s).slice(1); else toast('This source is not in the list.');
  });
}

// ---------- visuals ----------
const CDN_MERMAID = '/vendor/mermaid/mermaid.min.js';
const loaded = {};
function loadScript(src) { return loaded[src] ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('Could not load ' + src)); }; document.head.append(s); }); }
const COLS = ['#551F32', '#CF9035', '#B7593E', '#3E6B44'];
function niceStep(r) { const p = Math.pow(10, Math.floor(Math.log10(r / 6))); const m = r / 6 / p; return p * (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10); }
const fmt = (v) => { if (!isFinite(v)) return '—'; const a = Math.abs(v); return a !== 0 && (a < 1e-3 || a >= 1e6) ? v.toExponential(3) : (+v.toFixed(4)).toString(); };
function vizEl(spec) {
  const w = h('<figure class="viz"><figcaption class="vt"></figcaption><div class="vbody"></div><div class="vcap md"></div></figure>');
  $('.vt', w).textContent = spec?.title || ''; $('.vcap', w).innerHTML = md(spec?.caption || '');
  const body = $('.vbody', w);
  try {
    if (!spec || typeof spec !== 'object') throw new Error('empty');
    if (spec.kind === 'bars') body.append(barsEl(spec.labels || [], spec.values || []));
    else if (spec.kind === 'diagram') mermaidInto(body, spec.mermaid);
    else body.append(plotEl(spec));
  } catch (e) { body.innerHTML = `<p class="mut sm">This visual could not be drawn (${esc(e.message)}).</p>`; }
  return w;
}
function barsEl(labels, values, fmtv = fmt) { const max = Math.max(...values.map(Math.abs), 1e-9); return h(`<div class="bars">${labels.map((l, i) => `<div class="br"><span>${mdi(l)}</span><div><i style="width:${Math.max(0.5, 100 * Math.abs(values[i]) / max)}%"></i></div><b>${esc(fmtv(+values[i]))}</b></div>`).join('')}</div>`); }
async function mermaidInto(el, code) {
  el.innerHTML = spinner('Drawing the diagram…');
  try {
    await loadScript(CDN_MERMAID);
    if (!mermaidInto.ok) { mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables: { background: '#FFFDF8', primaryColor: '#FAF1E4', primaryTextColor: '#3C231F', primaryBorderColor: '#CF9035', lineColor: '#551F32', secondaryColor: '#F7EAE3', tertiaryColor: '#FFFDF8', fontFamily: '"Source Sans 3", sans-serif', fontSize: '14px' } }); mermaidInto.ok = 1; }
    code = String(code).replace(/\\n/g, '\n'); await mermaid.parse(code);
    const { svg } = await mermaid.render('mm' + rid(), code); el.innerHTML = `<div class="mmd">${svg}</div>`;
  } catch { $$('body>[id^=dmm]').forEach((x) => x.remove()); el.innerHTML = `<p class="mut sm">The diagram could not be drawn.</p><pre class="sm">${esc(code)}</pre>`; }
}
// Interactive plot of y=f(x) or a parametric curve, with sliders for parameters and a hover readout.
function plotEl(s, opts = {}) {
  if (!window.math) throw new Error('math library not loaded');
  const par = s.kind === 'parametric';
  const params = (s.params || []).filter((p) => p && /^[a-zA-Z]\w*$/.test(p.name)).map((p) => ({ ...p, min: +p.min, max: +p.max, step: +p.step || ((+p.max - +p.min) / 100) || 0.1, value: +p.value }));
  const curves = (s.curves || (s.expr ? [{ expr: s.expr, label: s.label }] : [])).map((c, i) => ({ ...c, col: COLS[i % 4], fx: math.compile(String(par ? c.x : c.expr)), fy: par ? math.compile(String(c.y)) : null }));
  if (!curves.length) throw new Error('no curves');
  const st = { x: (s.x || [-5, 5]).map(Number), t: (s.t || [0, 2 * Math.PI]).map(Number), y: s.y?.map(Number), vals: Object.fromEntries(params.map((p) => [p.name, p.value])) };
  const w = h('<div class="plot"><div class="cvw"><canvas></canvas></div><div class="rd mono" aria-live="polite"></div><div class="sl"></div><div class="row"><button class="btn sm gh" data-a="fit">Fit view</button><button class="btn sm gh" data-a="reset">Reset sliders</button></div></div>');
  const cv = $('canvas', w), rd = $('.rd', w);
  params.forEach((p) => { const id = 'p' + rid(); const r = h(`<label class="sli" for="${id}"><span class="sn"></span><input id="${id}" type="range" min="${p.min}" max="${p.max}" step="${p.step}" value="${p.value}"><b class="mono"></b></label>`); $('.sn', r).innerHTML = tex(p.name, false) + (p.label ? ' <span class="mut sm">' + mdi(p.label) + '</span>' : ''); const inp = $('input', r), out = $('b', r); out.textContent = fmt(p.value); inp.oninput = () => { st.vals[p.name] = +inp.value; out.textContent = fmt(+inp.value); draw(); opts.onChange?.(st.vals); }; p.inp = inp; p.out = out; $('.sl', w).append(r); });
  if (!params.length) $('[data-a=reset]', w).remove();
  const evalY = (c, X) => { const v = c.fx.evaluate({ ...st.vals, x: X }); return typeof v === 'number' ? v : v && typeof v.re === 'number' && Math.abs(v.im) < 1e-9 ? v.re : NaN; };
  const sample = () => curves.map((c) => { const pts = []; const N = par ? 700 : 600; for (let i = 0; i <= N; i++) { let X, Y; try { if (par) { const t = st.t[0] + (st.t[1] - st.t[0]) * i / N; const sc = { ...st.vals, t }; X = +c.fx.evaluate(sc); Y = +c.fy.evaluate(sc); } else { X = st.x[0] + (st.x[1] - st.x[0]) * i / N; Y = evalY(c, X); } } catch { X = NaN; Y = NaN; } pts.push([X, Y]); } return pts; });
  let view = null;
  const fit = () => { const d = sample(); const xs = [], ys = []; d.flat().forEach(([X, Y]) => { if (isFinite(X) && isFinite(Y)) { xs.push(X); ys.push(Y); } }); ys.sort((a, b) => a - b); xs.sort((a, b) => a - b);
    let y0, y1; if (st.y && !view) [y0, y1] = st.y; else if (ys.length) { y0 = ys[Math.floor(ys.length * 0.02)]; y1 = ys[Math.ceil(ys.length * 0.98) - 1]; const r = y1 - y0 || 1; if (y0 > 0 && y0 < r * 0.6) y0 = 0; if (y1 < 0 && -y1 < r * 0.6) y1 = 0; y0 -= r * 0.08; y1 += r * 0.08; } else { y0 = -1; y1 = 1; }
    let x0 = st.x[0], x1 = st.x[1]; if (par && xs.length) { x0 = xs[0]; x1 = xs[xs.length - 1]; const r = (x1 - x0) || 1; x0 -= r * 0.08; x1 += r * 0.08; }
    (s.points || []).forEach((p) => { if (isFinite(+p.y)) { y0 = Math.min(y0, +p.y); y1 = Math.max(y1, +p.y); } });
    if (par) { const W = cv.clientWidth || 600, H = cv.clientHeight || 340; const ax = (x1 - x0) / W, ay = (y1 - y0) / H; if (ax > ay) { const m = (y0 + y1) / 2, hh = ax * H / 2; y0 = m - hh; y1 = m + hh; } else { const m = (x0 + x1) / 2, hw = ay * W / 2; x0 = m - hw; x1 = m + hw; } }
    view = { x0, x1, y0, y1 }; };
  let hover = null;
  function draw() {
    const W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
    const dpr = devicePixelRatio || 1; cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!view) fit(); const { x0, x1, y0, y1 } = view; const X = (v) => (v - x0) / (x1 - x0) * W, Y = (v) => H - (v - y0) / (y1 - y0) * H;
    g.fillStyle = '#FFFDF8'; g.fillRect(0, 0, W, H); g.font = '11.5px Mono, monospace';
    const sx = niceStep(x1 - x0), sy = niceStep(y1 - y0); g.lineWidth = 1;
    for (let v = Math.ceil(x0 / sx) * sx; v <= x1; v += sx) { g.strokeStyle = '#EFE4D3'; g.beginPath(); g.moveTo(X(v), 0); g.lineTo(X(v), H); g.stroke(); g.fillStyle = '#7A665C'; g.fillText(fmt(+v.toPrecision(10)), X(v) + 3, Math.min(H - 4, Math.max(12, Y(0) + 13))); }
    for (let v = Math.ceil(y0 / sy) * sy; v <= y1; v += sy) { g.strokeStyle = '#EFE4D3'; g.beginPath(); g.moveTo(0, Y(v)); g.lineTo(W, Y(v)); g.stroke(); if (Math.abs(v) > sy / 2) { g.fillStyle = '#7A665C'; g.fillText(fmt(+v.toPrecision(10)), Math.min(W - 44, Math.max(3, X(0) + 4)), Y(v) - 3); } }
    g.strokeStyle = '#A08C7C'; g.lineWidth = 1.2; if (y0 < 0 && y1 > 0) { g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(W, Y(0)); g.stroke(); } if (x0 < 0 && x1 > 0) { g.beginPath(); g.moveTo(X(0), 0); g.lineTo(X(0), H); g.stroke(); }
    if (opts.shade) opts.shade(g, X, Y, W, H, st.vals);
    sample().forEach((pts, i) => { const c = curves[i]; g.strokeStyle = c.col; g.lineWidth = 2.2; g.setLineDash([[], [], [8, 5], [2, 4]][i % 4]); g.beginPath(); let pen = false, prev = null; for (const [a, b] of pts) { if (!isFinite(a) || !isFinite(b) || Math.abs(Y(b)) > H * 6 || (prev != null && Math.abs(Y(b) - Y(prev)) > H * 1.5)) { pen = false; prev = null; continue; } if (pen) g.lineTo(X(a), Y(b)); else { g.moveTo(X(a), Y(b)); pen = true; } prev = b; } g.stroke(); g.setLineDash([]);
      if (c.label) { let lp = null; for (let k = pts.length - 1; k >= 0; k--) { const [a, b] = pts[k]; if (isFinite(b) && b > y0 && b < y1 && a > x0 && a < x1) { lp = [a, b]; break; } } if (lp) { g.fillStyle = '#3C231F'; g.font = '600 13.5px "Source Sans 3", sans-serif'; const tw = g.measureText(String(c.label)).width; g.fillText(String(c.label), Math.min(W - tw - 6, X(lp[0]) - tw - 8), Math.max(15, Math.min(H - 8, Y(lp[1]) - 9))); } } });
    (s.points || []).forEach((p) => { const a = +p.x, b = +p.y; if (!isFinite(a) || !isFinite(b)) return; g.fillStyle = '#3C231F'; g.beginPath(); g.arc(X(a), Y(b), 4, 0, 7); g.fill(); if (p.label) { g.font = '13.5px "Source Sans 3", sans-serif'; g.fillText(String(p.label), X(a) + 7, Y(b) - 7); } });
    if (hover != null && !par) { const xv = x0 + (x1 - x0) * hover / W; g.strokeStyle = '#3C231F55'; g.beginPath(); g.moveTo(hover, 0); g.lineTo(hover, H); g.stroke(); const parts = [`x = ${fmt(xv)}`]; curves.forEach((c) => { let v; try { v = evalY(c, xv); } catch { v = NaN; } if (isFinite(v)) { g.fillStyle = c.col; g.beginPath(); g.arc(hover, Y(v), 4, 0, 7); g.fill(); } parts.push(`${c.label || 'y'} = ${fmt(v)}`); }); rd.textContent = parts.join('   '); }
    else rd.textContent = par ? '' : 'Move over the graph to read values.';
  }
  cv.addEventListener('pointermove', (e) => { const r = cv.getBoundingClientRect(); hover = e.clientX - r.left; draw(); }); cv.addEventListener('pointerleave', () => { hover = null; draw(); });
  w.addEventListener('click', (e) => { const a = e.target.closest('button')?.dataset.a; if (a === 'fit') { view = null; st.y = null; fit(); draw(); } if (a === 'reset') { params.forEach((p) => { st.vals[p.name] = p.value; p.inp.value = p.value; p.out.textContent = fmt(p.value); }); draw(); } });
  new ResizeObserver(() => draw()).observe(cv);
  w.redraw = () => { view = null; draw(); };
  return w;
}

// ---------- questions ----------
const TYPE = { mcq: 'Multiple choice', tf: 'True or false', fill: 'Fill in the blank', numeric: 'Calculation', short: 'Short answer', match: 'Matching' };
function numVal(s) { if (s == null || s === '') return null; s = String(s).trim().replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/[×·]/g, '*').replace(/[−–]/g, '-').replace(/÷/g, '/').replace(/(\d),(\d)/g, '$1.$2'); try { const v = math.evaluate(s); if (typeof v === 'number') return isFinite(v) ? v : null; if (v && typeof v.re === 'number' && Math.abs(v.im) < 1e-12) return v.re; if (v && typeof v.valueOf() === 'number') return +v.valueOf(); return null; } catch { return null; } }
const norm = (s) => String(s ?? '').toLowerCase().replace(/\$|\\/g, '').replace(/\s+/g, ' ').replace(/[.。]$/, '').trim();
function normQ(q, extra = {}) {
  if (!q || typeof q !== 'object' || !q.q) return null; q = { ...q, ...extra, id: q.id || rid() }; q.type = String(q.type || '').toLowerCase();
  if (q.type === 'mcq') { const o = q.options; if (!Array.isArray(o) || o.length < 2) return null; const a = +q.answer; if (!(a >= 0 && a < o.length)) return null; if (!q.shuffled) { const idx = shuffle(o.map((_, i) => i)); q.options = idx.map((i) => o[i]); q.why_wrong = Array.isArray(q.why_wrong) && q.why_wrong.length === o.length ? idx.map((i) => q.why_wrong[i]) : null; q.answer = idx.indexOf(a); q.shuffled = true; } }
  else if (q.type === 'tf') { if (typeof q.answer === 'string') q.answer = /^t/i.test(q.answer); if (typeof q.answer !== 'boolean') return null; }
  else if (q.type === 'numeric') { if (numVal(q.answer) == null) return null; }
  else if (q.type === 'match') { if (!Array.isArray(q.pairs) || q.pairs.length < 2 || q.pairs.some((p) => !Array.isArray(p) || p.length < 2)) return null; }
  else if (q.type === 'fill') { q.accept = [].concat(q.accept || [], q.answer || []).map(String).filter(Boolean); if (!q.accept.length) return null; }
  else if (q.type !== 'short') return null;
  if (!Array.isArray(q.solution)) q.solution = q.solution ? [String(q.solution)] : [];
  return q;
}
function answerText(q) { switch (q.type) { case 'mcq': return q.options[q.answer]; case 'tf': return q.answer ? 'True' : 'False'; case 'numeric': return q.answer_display ? `$${q.answer_display}$` : '`' + q.answer + '`'; case 'fill': return q.accept[0]; case 'match': return q.pairs.map((p) => `${p[0]} → ${p[1]}`).join('; '); default: return q.answer || ''; } }
const shown = (q, a) => typeof a === 'number' && q.options ? q.options[a] : q.type === 'tf' ? (a === true ? 'True' : a === false ? 'False' : a) : Array.isArray(a) ? a.join('; ') : a;
// ALAQSYBA Core grades everything it can deterministically; only free-text answers go to the AI.
async function grade(q, a) {
  switch (q.type) {
    case 'mcq': return { correct: a === q.answer };
    case 'tf': return { correct: a === q.answer };
    case 'match': { const n = q.pairs.filter((p, i) => a?.[i] === p[1]).length; return { correct: n === q.pairs.length, score: n / q.pairs.length }; }
    case 'numeric': { const u = numVal(a), v = numVal(q.answer); if (u == null) return { correct: false, unreadable: true, feedback: 'This answer could not be read as a number. Write it like 3/4, 2*pi, sqrt(2) or 1.25.' }; const tol = +q.tolerance || 1e-3; return { correct: Math.abs(u - v) <= Math.max(1e-9, tol * Math.max(1, Math.abs(v))) }; }
    case 'fill': { const n = norm(a); if (!n) return { correct: false }; if (q.accept.some((x) => norm(x) === n)) return { correct: true }; if (q.accept.some((x) => numVal(x) != null && numVal(x) === numVal(a))) return { correct: true }; break; }
    default: if (!String(a || '').trim()) return { correct: false, feedback: 'No answer given.' };
  }
  const r = await api('/ai/grade', { body: { q: q.q, ref: answerText(q), solution: q.solution.join(' | '), answer: a } });
  return { correct: !!r.correct, score: +r.score || 0, feedback: r.feedback || '', misconception: r.misconception || '', byAI: r.model };
}
function qCard(q, o = {}) {
  const exam = o.mode === 'exam'; const t0 = Date.now();
  const el = h(`<article class="qc"><header class="row"><span class="pill">${TYPE[q.type] || 'Question'}</span>${q.levelName ? `<span class="pill">${esc(q.levelName)}</span>` : ''}${o.tag ? `<span class="mut sm">${esc(o.tag)}</span>` : ''}</header><div class="qq md"></div><div class="qa"></div><div class="qh"></div><div class="qconf"></div><div class="qb row"></div><div class="qf" aria-live="polite"></div></article>`);
  $('.qq', el).innerHTML = md(q.q);
  const qa = $('.qa', el); let val = null; const name = 'q' + rid();
  const choice = (opts) => { qa.innerHTML = `<div class="opts" role="radiogroup">${opts.map((t, i) => `<button type="button" class="opt" role="radio" aria-checked="false" data-i="${i}"><span class="ol">${String.fromCharCode(65 + i)}</span><span class="ot">${mdi(t)}</span></button>`).join('')}</div>`; qa.onclick = (e) => { const b = e.target.closest('.opt'); if (!b || el.classList.contains('done')) return; $$('.opt', qa).forEach((x) => x.setAttribute('aria-checked', x === b)); val = q.type === 'tf' ? b.dataset.i === '0' : +b.dataset.i; o.onChange?.(); }; };
  if (q.type === 'mcq') choice(q.options);
  else if (q.type === 'tf') choice(['True', 'False']);
  else if (q.type === 'match') { const rights = shuffle(q.pairs.map((p) => p[1])); qa.innerHTML = `<div class="mt">${q.pairs.map((p, i) => `<label class="mr"><span>${mdi(p[0])}</span><select data-i="${i}" aria-label="Match for item ${i + 1}"><option value="">Choose…</option>${rights.map((r) => `<option>${esc(r)}</option>`).join('')}</select></label>`).join('')}</div>`; qa.onchange = () => { val = $$('select', qa).map((s) => s.value); o.onChange?.(); }; }
  else if (q.type === 'numeric') { qa.innerHTML = `<label class="sm mut" for="${name}">Your answer: 3/4, 2*pi, sqrt(2) and e^2 all work</label><input id="${name}" class="mono" autocomplete="off"><div class="pv mut sm"></div>`; const i = $('input', qa), pv = $('.pv', qa); i.oninput = () => { val = i.value; let s = ''; try { if (i.value.trim()) s = tex(math.parse(i.value.replace(/π/g, 'pi')).toTex(), false) + ' = ' + esc(fmt(numVal(i.value))); } catch { s = '—'; } pv.innerHTML = s; o.onChange?.(); }; i.onkeydown = (e) => { if (e.key === 'Enter' && !exam) check(); }; }
  else { qa.innerHTML = q.type === 'fill' ? `<label class="sm mut" for="${name}">Fill in the blank</label><input id="${name}" autocomplete="off">` : `<label class="sm mut" for="${name}">Your answer</label><textarea id="${name}" rows="4"></textarea>`; const i = $('input,textarea', qa); i.oninput = () => { val = i.value; o.onChange?.(); }; if (q.type === 'fill') i.onkeydown = (e) => { if (e.key === 'Enter' && !exam) check(); }; }
  if (q.hint && !exam) { const b = h('<button class="lnk" type="button">Show a hint</button>'); b.onclick = () => { $('.qh', el).innerHTML = `<p class="hint">${mdi(q.hint)}</p>`; }; $('.qh', el).append(b); }
  let conf = null;
  if (!exam) { const c = h('<div class="conf"><span class="mut sm">How sure are you?</span><div class="chips"><button class="chip" data-c="1">Guessing</button><button class="chip" data-c="2">Fairly sure</button><button class="chip" data-c="3">Certain</button></div></div>'); c.onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; conf = +b.dataset.c; $$('.chip', c).forEach((x) => x.setAttribute('aria-pressed', x === b)); }; $('.qconf', el).append(c); }
  const qb = $('.qb', el), qf = $('.qf', el);
  async function check() {
    if (el.classList.contains('done') || el.dataset.busy) return;
    if (val == null || val === '' || (Array.isArray(val) && val.every((x) => !x))) { toast('Answer first, then check.'); return; }
    el.dataset.busy = 1; qb.innerHTML = spinner('Checking…'); let r;
    try { r = await grade(q, val); } catch (e) { qb.innerHTML = ''; btns(); qf.replaceChildren(errBox(e)); delete el.dataset.busy; return; }
    delete el.dataset.busy;
    if (r.unreadable) { qb.innerHTML = ''; btns(); qf.replaceChildren(errBox(new Error(r.feedback))); return; }
    show(r); o.onResult?.(r, val, { ms: Date.now() - t0, confidence: conf });
  }
  function btns() { if (!exam) { const b = h('<button class="btn">Check answer</button>'); b.onclick = check; qb.append(b); } }
  function show(r) {
    el.classList.add('done', r.correct ? 'ok' : 'no'); qb.innerHTML = '';
    if (q.type === 'mcq' || q.type === 'tf') { const right = q.type === 'tf' ? (q.answer ? 0 : 1) : q.answer; const chosen = q.type === 'tf' ? (val === true ? 0 : val === false ? 1 : -1) : val; $$('.opt', qa).forEach((b, i) => { b.disabled = true; if (i === right) b.classList.add('right'); else if (i === chosen) b.classList.add('wrong'); }); }
    $$('input,textarea,select', qa).forEach((x) => x.disabled = true);
    const ww = q.type === 'mcq' && !r.correct && q.why_wrong?.[val];
    qf.innerHTML = `<div class="fb ${r.correct ? 'ok' : 'no'}"><b class="fbh">${r.correct ? 'Correct.' : r.score > 0 && r.score < 1 ? 'Partly right.' : 'Not quite.'}</b>${ww ? `<p>${mdi(ww)}</p>` : ''}${r.feedback ? `<div class="md">${md(r.feedback)}</div>` : ''}${!r.correct ? `<p><span class="mut">Correct answer:</span> ${mdi(answerText(q))}</p>` : ''}${q.solution.length ? `<details ${r.correct ? '' : 'open'}><summary>Step-by-step solution</summary><ol class="steps">${q.solution.map((s) => `<li class="md">${md(s)}</li>`).join('')}</ol></details>` : ''}${!r.correct && (r.misconception || q.concept) ? `<p class="sm"><span class="mut">Concept to review:</span> ${mdi(r.misconception || q.concept)}</p>` : ''}${r.byAI ? `<p class="xs mut">Graded by ${esc(r.byAI)}</p>` : ''}</div><div class="row fa"></div><div class="fx"></div>`;
    const fa = $('.fa', qf), fx = $('.fx', qf);
    const add = (t, fn, cls = 'btn sm gh') => { const b = h(`<button class="${cls}">${t}</button>`); b.onclick = () => fn(b); fa.append(b); };
    if (!r.correct) add('Explain my mistake', async (b) => { b.disabled = true; fx.innerHTML = spinner('Looking at your answer…'); try { const t = await api('/ai/explain-mistake', { body: { q: q.q, ref: answerText(q), solution: q.solution.join(' | '), answer: shown(q, val) } }); fx.innerHTML = `<div class="aibox md">${md(t.text)}<p class="xs mut">${esc(t.model)}</p></div>`; } catch (e) { fx.replaceChildren(errBox(e)); b.disabled = false; } });
    if (o.onSimilar) add('Similar question', () => o.onSimilar());
    add('Double-check this question', async (b) => { b.disabled = true; fx.innerHTML = spinner('Re-solving the question independently…'); try { const v = await api('/ai/verify', { body: { q: q.q, options: (q.options || q.pairs || []).map((x) => Array.isArray(x) ? x.join(' → ') : x).join(' | '), ref: answerText(q), solution: q.solution.join(' | ') } }); fx.innerHTML = `<div class="aibox md"><p><b>${v.verdict === 'correct' ? 'The answer checks out.' : v.verdict === 'wrong' ? 'This question had a mistake.' : 'The question is unclear.'}</b></p>${md(v.explanation)}${v.corrected_answer ? `<p><b>Corrected answer:</b> ${mdi(v.corrected_answer)}</p>` : ''}<p class="xs mut">${esc(v.model)}</p></div>`; } catch (e) { fx.replaceChildren(errBox(e)); b.disabled = false; } });
    if (o.onNext) add(o.nextLabel || 'Next question', () => o.onNext(), 'btn sm');
  }
  btns();
  return { el, get: () => val, show, q, ms: () => Date.now() - t0 };
}
Object.assign(L, { $, $$, esc, h, rid, shuffle, sleep, toast, ask, spinner, api, waitJob, errBox, tex, md, mdi, sourcesEl, wireCites, vizEl, barsEl, plotEl, mermaidInto, loadScript, fmt, fmtDate, fmtSize, numVal, normQ, answerText, grade, qCard, TYPE, pic, shown });
})();
