// ALAQSYBA app shell, router and learning views.
'use strict';
(() => {
const { $, $$, esc, h, toast, ask, spinner, api, waitJob, errBox, tex, md, mdi, sourcesEl, wireCites, vizEl, qCard, normQ, fmtDate, fmtSize, pic } = L;
const main = $('#main');
const S = { user: null, tok: 0, courses: null, settings: null };
L.S = S;
const LEVELS = [['zero', 'Start from zero'], ['beginner', 'Beginner'], ['intermediate', 'Intermediate'], ['advanced', 'Advanced'], ['university', 'University level'], ['research', 'Research level']];
const STYLES = [['intuitive', 'Intuitive'], ['formal', 'Formal academic'], ['derivation', 'Step-by-step derivation'], ['examples', 'Real-world examples'], ['visual', 'Visual'], ['socratic', 'Socratic questions'], ['exam', 'Exam preparation']];
const LV = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
const opts = (list, v) => list.map(([k, t]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${t}</option>`).join('');
const still = (t) => t === S.tok;
const ph = (title, sub, kicker = '', actions = '') => `<header class="ph"><div>${kicker ? `<div class="kicker">${kicker}</div>` : ''}<h1>${esc(title)}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${actions ? `<div class="row">${actions}</div>` : ''}</header>`;
const empty = (t, action = '', img = '') => `<div class="empty">${img ? pic(img) : ''}<p style="margin:0">${t}</p>${action}</div>`;

// ---------- icons and navigation ----------
const I = {
  home: '<path d="M3 10.5 12 4l9 6.5V20H3z"/><path d="M9.5 20v-6h5v6"/>', lib: '<path d="M4 4h4v16H4zM10 4h4v16h-4z"/><path d="m16 5 3.5-.8 2.6 15.3-3.5.7z"/>', course: '<path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1z"/><path d="M12 6v14"/>',
  tutor: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8.5 10h7M8.5 13h4"/>', practice: '<path d="m5 13 4 4L19 7"/>', exam: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 8h6M9 12h6M9 16h3"/>', review: '<path d="M20 11a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  tools: '<path d="M14.5 6.5a3.5 3.5 0 0 0 4.9 4.6L21 13l-8 8-3-3 8-8z" transform="translate(-4 -2)"/><path d="m4 20 5-5"/>', map: '<circle cx="6" cy="6" r="2.2"/><circle cx="18" cy="8" r="2.2"/><circle cx="9" cy="18" r="2.2"/><path d="M8 7l8 1M7 8l2 8M16.5 9.8 10.6 16.4"/>', notes: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>', chev: '<path d="m9 6 6 6-6 6"/>'
};
const ico = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
const NAV = [
  ['home', 'Home', 'home'], ['library', 'My library', 'lib'], ['courses', 'My courses', 'course'], ['tutor', 'AI tutor', 'tutor'], ['practice', 'Practice lab', 'practice'], ['exams', 'Exam center', 'exam'], ['review', 'Review', 'review', 'dueN'],
  ['tools', 'Tools', 'tools', null, [['calculus', 'Calculus lab'], ['stats', 'Statistics playground'], ['econometrics', 'Econometrics lab'], ['code', 'Code playground'], ['flashcards', 'Flashcard studio'], ['video', 'AI video studio'], ['mistakes', 'Mistake notebook']]],
  ['map', 'Knowledge map', 'map'], ['notes', 'Notes', 'notes'],
  ['settings', 'Settings', 'settings', null, [['settings-ai', 'AI models and keys'], ['usage', 'Usage and costs'], ['data', 'Data and account']]]
];
function renderNav() {
  $('#nav').innerHTML = NAV.map(([k, t, i, badge, sub]) => sub
    ? `<button class="grp" type="button" aria-expanded="false" data-g="${k}">${ico(i)}<span>${t}</span><svg class="chev" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">${I.chev}</svg></button><div class="sub" data-sub="${k}" hidden>${sub.map(([sk, st]) => `<a href="#${sk}" data-r="${sk}">${st}</a>`).join('')}</div>`
    : `<a href="#${k}" data-r="${k}">${ico(i)}<span>${t}</span>${badge ? `<span class="badge" id="${badge}" hidden></span>` : ''}</a>`).join('');
  $('#nav').onclick = (e) => { const g = e.target.closest('.grp'); if (g) { const open = g.getAttribute('aria-expanded') !== 'true'; g.setAttribute('aria-expanded', open); $(`[data-sub="${g.dataset.g}"]`).hidden = !open; } };
}
function markNav(r) {
  $$('#nav a').forEach((a) => a.dataset.r === r ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  for (const [k, , , , sub] of NAV) if (sub && sub.some(([sk]) => sk === r)) { const g = $(`[data-g="${k}"]`); g.setAttribute('aria-expanded', true); $(`[data-sub="${k}"]`).hidden = false; }
}
async function refreshSide() {
  try {
    const [st, set] = await Promise.all([api('/stats'), api('/settings')]); S.settings = set;
    const n = $('#dueN'); n.textContent = st.due || ''; n.hidden = !st.due;
    const roles = set.roles; const prov = Object.fromEntries(set.providers.map((p) => [p.id, p]));
    const up = (role) => (set.settings.roles[role]?.length ? set.settings.roles[role] : roles[role].models).some((k) => { const m = set.models.find((x) => x.key === k); const p = m && prov[m.provider]; return p && p.source !== 'missing' && !p.disabled && (!p.state || p.state === 'running') && (!m.paid || set.settings.budget.paidEnabled); });
    $('#aiDots').innerHTML = [['reasoning', 'Tutor'], ['multimodal', 'Documents'], ['fast', 'Core']].map(([r, t]) => `<span title="${esc(roles[r].label)}"><i class="${up(r) ? 'on' : ''}"></i>${t}</span>`).join('');
  } catch {}
}

// ---------- auth ----------
L.showAuth = async () => {
  const me = await api('/me', { public: true }).catch(() => ({}));
  const signup = me.signupOpen;
  $('#app').hidden = true; $('#top').hidden = true;
  let box = $('#auth'); if (!box) { box = h('<div id="auth"></div>'); document.body.append(box); }
  box.innerHTML = `<div class="authw"><div class="authl"><div class="brand big"><img src="/img/logo.webp" srcset="/img/logo.webp 1x, /img/logo@2x.webp 2x" width="340" height="58" alt="ALAQSYBA"></div><h1>${signup ? 'Set up your study space' : 'Welcome back'}</h1><p class="sub">${signup ? 'Create the first account on this server. Everything you upload stays in this server\u2019s database.' : 'Sign in to continue learning.'}</p>
  <form id="af"><label class="f" for="ae">Email</label><input id="ae" type="email" autocomplete="email" required>${signup ? '<label class="f" for="an">Name</label><input id="an" autocomplete="name">' : ''}<label class="f" for="ap">Password</label><input id="ap" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="8" required>
  <button class="btn" style="margin-top:18px;width:100%">${signup ? 'Create account' : 'Sign in'}</button><div id="am" aria-live="polite"></div></form></div><div class="authr">${pic('welcome')}<p>“Understanding is a kind of ecstasy.”</p><span class="mut sm">Carl Sagan</span></div></div>`;
  $('#af').onsubmit = async (e) => { e.preventDefault(); $('#am').innerHTML = ''; try { await api(signup ? '/auth/register' : '/auth/login', { public: true, body: { email: $('#ae').value, password: $('#ap').value, name: $('#an')?.value } }); box.remove(); start(); } catch (err) { $('#am').replaceChildren(errBox(err)); } };
};

// ---------- router ----------
const V = {};
L.V = V;
function route() {
  const hh = decodeURIComponent(location.hash.slice(1)) || 'home';
  let [r, ...a] = hh.split('-');
  if (['settings', 'ai'].includes(r) && a[0] === 'ai') { r = 'settings-ai'; a = a.slice(1); }
  S.tok++; main.innerHTML = ''; scrollTo(0, 0);
  const view = V[r] || L.T?.[r] || V.home;
  markNav(V[r] || L.T?.[r] ? r : 'home');
  $('#side').classList.remove('open'); $('#menu').setAttribute('aria-expanded', false);
  Promise.resolve(view(...a)).catch((e) => { if (e.code !== 'auth') main.replaceChildren(errBox(e)); });
}
addEventListener('hashchange', route);
L.route = route;

// ---------- home ----------
V.home = async () => {
  const t = S.tok;
  const hr = new Date().getHours(); const greet = hr < 5 ? 'Good night' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const [st, courses, docs, chats] = await Promise.all([api('/stats'), api('/courses'), api('/documents'), api('/chats')]);
  if (!still(t)) return;
  const week = Object.entries(st.days).filter(([d]) => (Date.now() - new Date(d)) < 7 * 864e5).reduce((a, [, v]) => a + v.sec, 0);
  const acc = st.answered ? Math.round(100 * st.correct / st.answered) : null;
  const days = [...Array(14)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 13 + i); const k = d.toLocaleDateString('sv'); return [d, st.days[k] || { sec: 0, n: 0, ok: 0 }]; });
  // One scale for both series, rounded up to a number that is easy to read.
  const top = Math.max(...days.map(([, v]) => Math.max(v.sec / 60, v.ok || 0))); const mx = [10, 20, 30, 40, 60, 80, 100, 120, 160, 200, 300, 400, 600, 1000, 1440].find((x) => x >= top) || Math.ceil(top);
  main.innerHTML = `<header class="ph home-h"><div><h1>${greet}${S.user.name ? ', ' + esc(S.user.name.split(' ')[0]) : ''}.</h1><p class="sub">${courses.length ? 'Pick up where you left off, or bring something new to learn.' : 'Bring a textbook, slides, a lecture video or a link. ALAQSYBA turns it into a course.'}</p></div>${pic('home')}</header>
  <div class="homeg"><section class="panel drop-p"><div class="dzh"></div><div class="row" style="margin-top:12px"><input id="hl" type="url" placeholder="Or paste a link to a web page or a YouTube lecture" style="flex:1"><button class="btn gh" id="hlb">Add link</button></div></section>
  <section class="panel"><header><h3>Continue</h3><a class="more" href="#courses">All courses</a></header>${courses.length ? courses.slice(0, 3).map((c) => `<a class="cont" href="#course-${c.id}"><b>${esc(c.title)}</b><span class="mut sm">${esc(c.subject || '')}${c.subject ? ' · ' : ''}${c.done} of ${c.lessons} lessons</span><div class="bar"><i style="width:${c.lessons ? 100 * c.done / c.lessons : 0}%"></i></div></a>`).join('') : empty('No courses yet. Upload material on the left, then build a course from it.', '', 'book')}</section></div>
  <section class="figs">${[[st.streak, 'day streak'], [Math.round(week / 60), 'minutes this week'], [acc == null ? '—' : acc + '%', 'answers correct'], [st.due, 'cards due today', '#review'], [docs.length, 'sources in your library', '#library']].map(([v, l, href]) => `<${href ? `a href="${href}"` : 'div'} class="fig"><b>${v}</b><span>${l}</span></${href ? 'a' : 'div'}>`).join('')}</section>
  <div class="grid g2"><section class="panel"><header><h3>Study time and correct answers</h3><span class="mut sm">last 14 days</span></header><div class="leg"><span>Study time, minutes</span><span class="k">Correct answers</span></div><div class="act">${[1, 0.5, 0].map((f) => `<div class="gl" style="bottom:${22 + 146 * f}px"><b>${mx * f}</b></div>`).join('')}${days.map(([d, v]) => { const m = Math.round(v.sec / 60), ok = v.ok || 0; const t2 = `${d.toLocaleDateString()}: ${m} min, ${ok} of ${v.n} answers correct`; return `<div class="dy" role="img" aria-label="${t2}" data-t="${d.toLocaleDateString()}\n${m} min\n${ok} of ${v.n} answers correct"><i style="height:${v.sec ? Math.max(2, 100 * v.sec / 60 / mx) : 0}%"></i><i class="k" style="height:${ok ? Math.max(2, 100 * ok / mx) : 0}%"></i><span>${d.getDate()}</span></div>`; }).join('')}</div></section>
  <section class="panel"><header><h3>Recent</h3><a class="more" href="#library">Library</a></header><ul class="rec">${[...docs.slice(0, 4).map((d) => `<li><a href="#reader-${d.id}">${esc(d.name)}</a><span class="pill ${d.status === 'ready' ? 'ok' : d.status === 'failed' ? 'bad' : ''}">${esc(d.status)}</span></li>`), ...chats.slice(0, 3).map((c) => `<li><a href="#tutor-${c.id}">${esc(c.title)}</a><span class="mut xs">tutor</span></li>`)].join('') || '<li class="mut">Nothing yet.</li>'}</ul></section></div>`;
  $('.dzh', main).append(dropZone(async (files) => { await uploadFiles(files); location.hash = 'library'; }, true));
  $('#hlb').onclick = async () => { const u = $('#hl').value.trim(); if (!u) return; try { await api('/documents/link', { body: { url: u } }); toast('Link added. It is being processed.'); location.hash = 'library'; } catch (e) { toast(e.message); } };
};

// ---------- library ----------
function dropZone(onFiles, big) {
  const id = 'f' + L.rid();
  const z = h(`<div class="dz${big ? ' big' : ''}" tabindex="0" role="button" aria-label="Upload files"><input type="file" id="${id}" multiple hidden><svg width="34" height="34" viewBox="0 0 48 48" aria-hidden="true"><path d="M14 30v6h20v-6M24 10v18M16 18l8-8 8 8" fill="none" stroke="#B7593E" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><b>Drop your learning material</b><span class="mut sm">PDF · PPTX · DOCX · EPUB · XLSX · CSV · TXT · MD · images · MP3 · WAV · MP4 · MOV</span><span class="btn" aria-hidden="true">Choose files</span></div>`);
  const inp = $('input', z);
  z.onclick = (e) => { if (e.target !== inp) inp.click(); }; z.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } };
  inp.onchange = () => { onFiles([...inp.files]); inp.value = ''; };
  z.ondragover = (e) => { e.preventDefault(); z.classList.add('over'); }; z.ondragleave = () => z.classList.remove('over');
  z.ondrop = (e) => { e.preventDefault(); z.classList.remove('over'); const f = [...(e.dataTransfer?.files || [])]; if (f.length) onFiles(f); };
  return z;
}
async function uploadFiles(files) {
  const fd = new FormData(); files.forEach((f) => fd.append('files', f));
  toast(`Uploading ${files.length} file${files.length > 1 ? 's' : ''}…`, 2500);
  try {
    const r = await api('/documents', { body: fd });
    const bad = r.filter((d) => d.status === 'rejected'); const dup = r.filter((d) => d.duplicate);
    if (bad.length) toast(bad.map((d) => d.error).join(' '), 8000); else if (dup.length) toast(`${dup.length} file(s) were already in your library.`);
    return r;
  } catch (e) { toast(e.message, 7000); return []; }
}
const KIND = { pdf: 'PDF', pptx: 'Slides', docx: 'Word', epub: 'Book', xlsx: 'Sheet', text: 'Text', image: 'Image', audio: 'Audio', video: 'Video', youtube: 'YouTube', web: 'Web page' };
V.library = async () => {
  const t = S.tok;
  main.innerHTML = ph('My library', 'Every source you bring is stored here with its original file, read page by page and indexed for search and citations.', '', '<button class="btn" data-a="course">Build a course</button>') +
    `<div class="split"><section><div class="row" style="margin-bottom:12px"><input id="ls" placeholder="Search inside all your sources" style="flex:1 1 220px"><div class="chips" id="lk"></div></div><div id="lsr"></div><div class="scroll"><table class="t" id="lt"></table></div></section>
    <aside class="grid" style="align-content:start"><section class="panel"><div class="dzh"></div></section><section class="panel"><h3>Add a link or text</h3><label class="f" for="lu">Web page or YouTube link</label><div class="row"><input id="lu" type="url" placeholder="https://" style="flex:1"><button class="btn gh" data-a="link">Add</button></div><label class="f" for="lp">Paste text</label><textarea id="lp" placeholder="Lecture notes, an article, a chapter"></textarea><button class="btn gh sm" data-a="paste" style="margin-top:8px">Add text</button><p class="xs mut" style="margin-top:12px">Video, audio, YouTube and scanned pages are read by the multimodal AI (Gemini by default). Text documents are read on this server without AI.</p></section></aside></div>`;
  $('.dzh', main).append(dropZone(async (f) => { await uploadFiles(f); load(); }));
  let docs = [], filter = '';
  const load = async () => {
    docs = await api('/documents'); if (!still(t)) return;
    const kinds = [...new Set(docs.map((d) => d.kind))];
    $('#lk').innerHTML = ['', ...kinds].map((k) => `<button class="chip" data-k="${k}" aria-pressed="${filter === k}">${k ? KIND[k] || k : 'All'}</button>`).join('');
    const list = docs.filter((d) => !filter || d.kind === filter);
    $('#lt').innerHTML = list.length ? `<thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Status</th><th>Added</th><th></th></tr></thead><tbody>${list.map((d) => `<tr><td><a href="#reader-${d.id}">${esc(d.name)}</a>${d.error ? `<div class="xs" style="color:var(--bad)">${esc(d.error)}</div>` : ''}${d.meta?.ocrMissing ? `<div class="xs" style="color:var(--warn)">${d.meta.ocrMissing} scanned page(s) not read. ${esc(d.meta.ocrError || 'Add a multimodal AI key and retry.')}</div>` : ''}${d.meta?.incomplete ? '<div class="xs" style="color:var(--warn)">The end of this recording may be missing</div>' : ''}</td><td><span class="pill">${KIND[d.kind] || d.kind}</span></td><td class="mut sm">${fmtSize(d.size)}${d.units ? ` · ${d.units} ${d.kind === 'pptx' ? 'slides' : ['audio', 'video', 'youtube'].includes(d.kind) ? 'segments' : d.kind === 'pdf' ? 'pages' : 'parts'}` : ''}</td><td>${d.status === 'ready' ? '<span class="pill ok">ready</span>' : d.status === 'failed' ? '<span class="pill bad">failed</span>' : `<span class="row sm"><span class="spin"></span>${d.status} ${d.progress ? Math.round(d.progress * 100) + '%' : ''}</span>`}</td><td class="mut sm">${fmtDate(d.created)}</td><td class="row" style="flex-wrap:nowrap">${d.status === 'failed' || (d.status === 'ready' && d.meta?.ocrMissing) ? `<button class="btn sm gh" data-re="${d.id}">Retry</button>` : ''}<button class="btn sm danger" data-del="${d.id}" aria-label="Delete ${esc(d.name)}">Delete</button></td></tr>`).join('')}</tbody>` : `<tbody><tr><td>${empty('Your library is empty. Drop a file on the right to start.', '', 'cat-walk')}</td></tr></tbody>`;
    if (docs.some((d) => !['ready', 'failed'].includes(d.status))) setTimeout(() => still(t) && load(), 2000);
  };
  main.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if ('k' in b.dataset) { filter = b.dataset.k; load(); }
    if (b.dataset.del) { const d = docs.find((x) => x.id === b.dataset.del); if (await ask(`Delete “${d.name}”? The original file, its extracted text, search index and notes linked to it are removed. Courses built from it keep their lessons.`, 'Delete', true)) { await api('/documents/' + d.id, { method: 'DELETE' }); load(); } }
    if (b.dataset.re) { const cost = docs.find((x) => x.id === b.dataset.re)?.meta?.needsConfirm; if (cost && !await ask(cost + ' Continue?', 'Continue')) return; await api(`/documents/${b.dataset.re}/reprocess`, { body: { confirmed: !!cost } }); load(); }
    if (b.dataset.a === 'link') { try { await api('/documents/link', { body: { url: $('#lu').value.trim() } }); $('#lu').value = ''; load(); } catch (err) { toast(err.message); } }
    if (b.dataset.a === 'paste') { try { await api('/documents/text', { body: { text: $('#lp').value, name: $('#lp').value.trim().split('\n')[0].slice(0, 60) } }); $('#lp').value = ''; load(); } catch (err) { toast(err.message); } }
    if (b.dataset.a === 'course') newCourse(docs.filter((d) => d.status === 'ready'));
  };
  let st0; $('#ls').oninput = (e) => { clearTimeout(st0); st0 = setTimeout(async () => { const q = e.target.value.trim(); const box = $('#lsr'); if (q.length < 3) { box.innerHTML = ''; return; } const r = await api('/search?q=' + encodeURIComponent(q)); box.innerHTML = `<div class="panel" style="margin-bottom:16px"><h4>${r.length} passage${r.length === 1 ? '' : 's'} found</h4><div class="srcs">${r.map((x) => `<a href="#reader-${x.docId}-${encodeURIComponent(x.loc)}"><b>${esc(x.loc)}</b>${esc(x.name)}<div class="mut xs">${esc(x.excerpt)}…</div></a>`).join('')}</div></div>`; }, 300); };
  load();
};

// ---------- reader ----------
V.reader = async (docId, ...locParts) => {
  const t = S.tok; const loc = locParts.join('-');
  const [d, chunks] = await Promise.all([api('/documents/' + docId), api(`/documents/${docId}/chunks`)]);
  if (!still(t)) return;
  const page = chunks.find((c) => c.loc === loc)?.ref?.page;
  const media = ['audio', 'video'].includes(d.kind);
  main.innerHTML = ph(d.name, `${KIND[d.kind] || d.kind} · ${chunks.length} indexed parts${d.meta?.words ? ' · about ' + d.meta.words.toLocaleString() + ' words' : ''}`, '<a href="#library">My library</a>', `${d.kind === 'pdf' || media || d.kind === 'image' ? `<a class="btn gh sm" href="/api/documents/${d.id}/file" target="_blank" rel="noopener">Open original</a>` : ''}<button class="btn gh sm" data-a="cards">Make flashcards</button><button class="btn sm" data-a="course">Build a course</button>`) +
    `<div class="reader ${d.kind === 'pdf' || media ? 'two' : ''}">${d.kind === 'pdf' ? `<iframe class="pdfv" title="Original PDF" src="/api/documents/${d.id}/file#page=${page || 1}"></iframe>` : media ? `<${d.kind} class="mediav" controls src="/api/documents/${d.id}/file"></${d.kind}>` : ''}
    <div class="rtext"><p class="mut sm">Select any passage to ask the tutor about it or save it as a note.</p>${chunks.map((c) => `<section class="rc ${c.loc === loc ? 'hl' : ''}" id="rc-${c.ord}" data-loc="${esc(c.loc)}"><header class="row"><button class="locb" data-t="${c.ref?.t ?? ''}" data-p="${c.ref?.page ?? ''}">${esc(c.loc)}</button></header><div class="md">${md(c.text)}</div></section>`).join('') || empty('No text has been extracted yet.')}</div></div>
    <div class="selbar" hidden><button class="btn sm" data-a="ask">Ask the tutor</button><button class="btn sm gh" data-a="note">Save as note</button></div>`;
  const hl = $('.rc.hl', main); if (hl) hl.scrollIntoView({ block: 'center' });
  const bar = $('.selbar', main); let sel = null;
  document.onselectionchange = () => { const s = getSelection(); const txt = s?.toString().trim(); const rc = s?.anchorNode && s.anchorNode.parentElement?.closest('.rc'); if (txt && txt.length > 3 && rc) { sel = { text: txt, loc: rc.dataset.loc }; const r = s.getRangeAt(0).getBoundingClientRect(); bar.hidden = false; bar.style.top = (scrollY + r.bottom + 8) + 'px'; bar.style.left = Math.max(8, Math.min(innerWidth - 260, r.left)) + 'px'; } else bar.hidden = true; };
  main.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('locb')) { if (b.dataset.p) $('.pdfv', main).src = `/api/documents/${d.id}/file#page=${b.dataset.p}`; if (b.dataset.t !== '' && $('.mediav', main)) { const m = $('.mediav', main); m.currentTime = +b.dataset.t; m.play(); } }
    if (b.dataset.a === 'ask' && sel) { const c = await api('/chats', { body: { title: `About ${d.name}, ${sel.loc}` } }); sessionStorage.setItem('lumen-pending', JSON.stringify({ chat: c.id, selection: sel.text, loc: sel.loc, docId: d.id })); location.hash = 'tutor-' + c.id; }
    if (b.dataset.a === 'note' && sel) { const n = await api('/notes', { body: { title: `${d.name}, ${sel.loc}`, body: '> ' + sel.text + '\n\n', docId: d.id, loc: sel.loc } }); location.hash = 'notes-' + n.id; }
    if (b.dataset.a === 'cards') { b.disabled = true; try { const r = await api('/flashcards/generate', { body: { docId: d.id, n: 15 } }); toast(`${r.created} flashcards created.`); } catch (err) { toast(err.message); } b.disabled = false; }
    if (b.dataset.a === 'course') newCourse([d]);
  };
};

// ---------- courses ----------
async function newCourse(preselected = []) {
  const docs = (await api('/documents')).filter((d) => d.status === 'ready');
  const s = (S.settings || await api('/settings')).settings;
  const m = h(`<div class="modal"><div class="panel nc"><h2>Build a course</h2><p class="mut sm">ALAQSYBA reads the sources you pick, finds the concepts and the prerequisites, and orders them into modules and lessons. It runs in the background: you can close the page.</p>
  <label class="f">Sources</label><div class="ncl">${docs.map((d) => `<label class="ck"><input type="checkbox" value="${d.id}" ${preselected.some((p) => p.id === d.id) ? 'checked' : ''}> ${esc(d.name)} <span class="pill">${KIND[d.kind] || d.kind}</span></label>`).join('') || '<p class="mut sm">No ready sources. You can still build a course from a topic.</p>'}</div>
  <label class="f" for="nt">Topic or wish (optional with sources)</label><input id="nt" placeholder="e.g. Introduction to econometrics, focus on regression">
  <div class="grid g2"><label><span class="f">Level</span><select id="nl">${opts(LEVELS, s.teaching.level)}</select></label><label><span class="f">Teaching style</span><select id="ns">${opts(STYLES, s.teaching.style)}</select></label></div>
  <label class="f" for="ng">Goal (optional)</label><input id="ng" placeholder="e.g. pass my midterm in three weeks">
  <div class="row" style="margin-top:18px;justify-content:flex-end"><button class="btn gh" data-v="0">Cancel</button><button class="btn" data-v="1">Build the course</button></div><div id="nm" aria-live="polite"></div></div></div>`);
  document.body.append(m);
  m.onclick = async (e) => {
    const b = e.target.closest('button[data-v]'); if (!b && e.target !== m) return;
    if (!b || b.dataset.v === '0') { m.remove(); return; }
    b.disabled = true;
    try {
      const r = await api('/courses', { body: { docIds: $$('.ncl input:checked', m).map((x) => x.value), topic: $('#nt', m).value, level: $('#nl', m).value, style: $('#ns', m).value, goal: $('#ng', m).value } });
      $('#nm', m).innerHTML = spinner('Starting…');
      const j = await waitJob(r.job, (x) => { const sp = $('#nm span', m); if (sp) sp.textContent = (x.message || x.status) + (x.progress ? ` · ${Math.round(x.progress * 100)}%` : ''); });
      m.remove(); location.hash = 'course-' + j.result.courseId;
    } catch (err) { $('#nm', m).replaceChildren(errBox(err)); b.disabled = false; }
  };
}
L.newCourse = newCourse;
V.courses = async () => {
  const t = S.tok; const cs = await api('/courses'); if (!still(t)) return;
  main.innerHTML = ph('My courses', 'Courses ALAQSYBA built from your sources. Each one keeps your progress, lessons and conversations.', '', '<button class="btn" data-a="new">New course</button>') +
    (cs.length ? `<div class="grid g3">${cs.map((c) => `<a class="ccard" href="#course-${c.id}"><span class="mut sm">${esc(c.subject || 'Course')}</span><b>${esc(c.title)}</b><p class="mut sm">${esc((c.overview || '').slice(0, 140))}</p><span class="mut xs">${c.lessons} lessons · ${c.done} done · ${c.docIds?.length || 0} sources</span><div class="bar"><i style="width:${c.lessons ? 100 * c.done / c.lessons : 0}%"></i></div></a>`).join('')}</div>` : empty('No courses yet.', '<button class="btn" data-a="new">Build your first course</button>', 'book'));
  main.onclick = (e) => { if (e.target.closest('[data-a=new]')) newCourse(); };
};
const allL = (c) => c.modules.flatMap((m) => m.lessons);
V.course = async (cid) => {
  const t = S.tok; const c = await api('/courses/' + cid); if (!still(t)) return;
  const ls = allL(c); const st = (l) => c.progress[l.id]?.status || 'new';
  const next = ls.find((l) => !['done', 'skipped'].includes(st(l))) || ls[0];
  const done = ls.filter((l) => ['done', 'skipped'].includes(st(l))).length;
  let k = 0;
  main.innerHTML = ph(c.title, esc(c.overview || ''), `<a href="#courses">My courses</a> / ${esc(c.subject || '')}`, `<a class="btn" href="#lesson-${c.id}-${next.id}">${done ? 'Continue' : 'Start'}: ${esc(next.title)}</a>`) +
  `<div class="tabs" role="tablist">${['Roadmap', 'Overview', 'Sources'].map((x, i) => `<button role="tab" aria-selected="${i === 0}" data-tab="${i}">${x}</button>`).join('')}<span class="sp"></span><a href="#map-${c.id}">Knowledge map</a><a href="#exams-${c.id}">Exam</a></div>
  <div class="cgrid"><div data-pane="0"><div class="cprog"><div class="bar"><i style="width:${100 * done / ls.length}%"></i></div><span class="mut sm">${done} of ${ls.length} lessons · mastery is measured from your answers, not from opening lessons</span></div>
  ${c.modules.map((mo, mi) => `<section class="mod"><h3><span class="mut">Module ${mi + 1}</span>${esc(mo.title)}</h3><ol class="ls">${mo.lessons.map((l) => { k++; const s = st(l); const ma = c.mastery[l.id]; return `<li class="lr ${s}"><span class="dot">${s === 'done' ? '✓' : k}</span><a href="#lesson-${c.id}-${l.id}"><b>${esc(l.title)}</b><span class="mut sm">${mdi(l.goal)}</span><span class="row tags">${l.kind === 'prerequisite' ? '<span class="pill warn">prerequisite</span>' : ''}${l.kind === 'advanced' ? '<span class="pill">advanced</span>' : ''}${l.where ? `<span class="pill src">${esc(l.where)}</span>` : c.docIds?.length && !l.from_sources ? '<span class="pill">added, not in your sources</span>' : ''}${ma ? `<span class="pill ${ma.mastery >= 0.8 ? 'ok' : ma.mastery < 0.5 ? 'bad' : ''}">${Math.round(ma.mastery * 100)}% mastery · ${ma.right + ma.wrong} answers</span>` : ''}${c.written.includes(l.id) ? '' : '<span class="pill">not written yet</span>'}</span></a><button class="btn sm gh" data-skip="${l.id}">${s === 'skipped' ? 'Unskip' : 'I know this'}</button></li>`; }).join('')}</ol></section>`).join('')}
  <section class="panel" style="margin-top:22px"><h3>Change the path</h3><p class="mut sm">Tell ALAQSYBA what to skip, add or reorder.</p><textarea id="ro" placeholder="e.g. I already know probability. Add more on hypothesis testing and a lesson on finance applications."></textarea><button class="btn sm" data-a="reorg" style="margin-top:8px">Update the path</button><div id="ros"></div></section></div>
  <div data-pane="1" hidden><div class="grid g2"><section class="panel"><h3>You will be able to</h3><ul>${(c.objectives || []).map((o) => `<li>${mdi(o)}</li>`).join('')}</ul></section><section class="panel"><h3>What it assumes</h3><ul class="pre">${(c.prerequisites || []).map((p) => `<li><b>${mdi(p.title)}</b> <span class="mut sm">${mdi(p.why)}</span></li>`).join('') || '<li class="mut">Nothing special.</li>'}</ul></section></div>
  ${c.glossary?.length ? `<section class="panel" style="margin-top:18px"><h3>Glossary</h3><dl class="gl">${c.glossary.map((g) => `<div><dt>${mdi(g.term)}</dt><dd class="mut">${mdi(g.def)}</dd></div>`).join('')}</dl></section>` : ''}
  <section class="panel flat" style="margin-top:18px"><div class="row"><label>Level <select id="cl">${opts(LEVELS, c.level)}</select></label><label>Style <select id="cs">${opts(STYLES, c.style)}</select></label><button class="btn sm gh" data-a="save">Save</button><span class="sp"></span><button class="btn sm danger" data-a="del">Delete course</button></div><p class="xs mut">Built by ${esc(c.model || 'AI')} · lessons not yet written will use the new level and style.</p></section></div>
  <div data-pane="2" hidden>${(c.docs || []).length ? `<ul class="rec">${c.docs.map((d) => `<li><a href="#reader-${d.id}">${esc(d.name)}</a><span class="pill">${KIND[d.kind] || d.kind}</span></li>`).join('')}</ul>` : empty('This course was built from a topic, without uploaded sources.')}</div></div>`;
  main.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.tab) { $$('[data-tab]', main).forEach((x) => x.setAttribute('aria-selected', x === b)); $$('[data-pane]', main).forEach((p) => p.hidden = p.dataset.pane !== b.dataset.tab); }
    if (b.dataset.skip) { const p = { ...(c.progress[b.dataset.skip] || {}) }; p.status = p.status === 'skipped' ? 'started' : 'skipped'; await api(`/courses/${c.id}/progress/${b.dataset.skip}`, { method: 'PUT', body: p }); route(); }
    if (b.dataset.a === 'reorg') { const ins = $('#ro').value.trim(); if (!ins) return; b.disabled = true; $('#ros').innerHTML = spinner('Reorganising…'); try { const r = await api(`/courses/${c.id}/reorganize`, { body: { instruction: ins } }); toast(r.note); route(); } catch (err) { $('#ros').replaceChildren(errBox(err)); b.disabled = false; } }
    if (b.dataset.a === 'save') { await api('/courses/' + c.id, { method: 'PUT', body: { level: $('#cl').value, style: $('#cs').value } }); toast('Saved.'); }
    if (b.dataset.a === 'del' && await ask(`Delete “${c.title}” with its lessons, progress and cards? Your sources stay in the library.`, 'Delete', true)) { await api('/courses/' + c.id, { method: 'DELETE' }); location.hash = 'courses'; }
  };
};

// ---------- lesson ----------
const SEC = [['idea', 'The idea'], ['why', 'Why it matters'], ['steps', 'Step by step'], ['formulas', 'Formulas'], ['visual', 'See it'], ['examples', 'Worked examples'], ['mistakes', 'Common mistakes'], ['precise', 'The precise version'], ['check', 'Check yourself']];
V.lesson = async (cid, lid) => {
  const t = S.tok; const c = await api('/courses/' + cid); if (!still(t)) return;
  const ls = allL(c); const i = ls.findIndex((l) => l.id === lid); const l = ls[i]; if (!l) { main.replaceChildren(errBox(new Error('Lesson not found.'))); return; }
  const prog = c.progress[lid] || {};
  if (!prog.status || prog.status === 'new') { prog.status = 'started'; api(`/courses/${cid}/progress/${lid}`, { method: 'PUT', body: prog }); }
  localStorage.setItem('lumen-last', JSON.stringify({ cid, lid }));
  main.innerHTML = ph(l.title, mdi(l.goal), `<a href="#course-${cid}">${esc(c.title)}</a> / lesson ${i + 1} of ${ls.length}${l.where ? ' · ' + esc(l.where) : ''}`, `<span class="seg"><a aria-current="page" href="#lesson-${cid}-${lid}">Learn</a><a href="#practice-${cid}-${lid}">Practice</a></span>`) + `<div class="lgrid"><div class="lbody">${spinner('Loading the lesson…')}</div><aside class="tutorp"></aside></div>`;
  const body = $('.lbody', main);
  let r = await api(`/courses/${cid}/lessons/${lid}`); if (!still(t)) return;
  if (!r.lesson) {
    body.innerHTML = `<section class="panel gen">${pic('pen')}<h3>Writing this lesson</h3><p class="mut">ALAQSYBA is finding the relevant pages of your sources and writing the explanation, formulas, worked examples and checks. This takes a minute or two and continues if you leave.</p>${spinner('Starting…')}</section>`;
    try {
      const jid = r.job && ['queued', 'running'].includes(r.job.status) ? r.job.id : (await api(`/courses/${cid}/lessons/${lid}/generate`, { body: {} })).job;
      await waitJob(jid, (x) => { const sp = $('.gen span', body); if (sp) sp.textContent = (x.message || x.status) + ' · ' + Math.round((x.progress || 0) * 100) + '%'; }, () => !still(t));
      if (!still(t)) return; r = await api(`/courses/${cid}/lessons/${lid}`);
    } catch (e) { if (still(t)) body.replaceChildren(errBox(e, route)); return; }
  }
  renderLesson(body, c, l, r.lesson, ls[i - 1], ls[i + 1]);
  tutorPanel($('.tutorp', main), c, l);
};
function renderLesson(body, c, l, L2, prev, next) {
  const arr = (x) => Array.isArray(x) ? x : x ? [x] : [];
  const has = { idea: 1, why: arr(L2.why).length, steps: arr(L2.steps).length, formulas: arr(L2.formulas).length, visual: L2.visual && typeof L2.visual === 'object', examples: arr(L2.examples).length, mistakes: arr(L2.mistakes).length, precise: arr(L2.academic).length, check: arr(L2.check).length };
  body.innerHTML = `<nav class="secnav scroll sm">${SEC.filter((s) => has[s[0]]).map((s) => `<a href="#" data-s="${s[0]}">${s[1]}</a>`).join('')}</nav>
  <p class="ground sm"><span class="pill src">${L2.sources?.length ? `${L2.sources.length} source passages` : 'general knowledge'}</span> ${mdi(L2.grounding || '')}</p>
  <section id="s-idea"><h2>The idea</h2><div class="md big">${arr(L2.intuition).map((p) => md(p)).join('')}</div>${L2.analogy ? `<div class="analogy"><h4>An analogy</h4><div class="md">${md(L2.analogy)}</div></div>` : ''}</section>
  ${has.why ? `<section id="s-why"><h2>Why it matters</h2><div class="md">${arr(L2.why).map((p) => md(p)).join('')}</div></section>` : ''}
  ${has.steps ? `<section id="s-steps"><h2>Step by step</h2><ol class="stp">${arr(L2.steps).map((s) => `<li><b>${mdi(s.title)}</b><div class="md">${md(s.text)}</div></li>`).join('')}</ol></section>` : ''}
  ${has.formulas ? '<section id="s-formulas"><h2>Formulas</h2><div class="fs"></div></section>' : ''}
  ${has.visual ? '<section id="s-visual"><h2>See it</h2><div class="vh"></div></section>' : ''}
  ${has.examples ? '<section id="s-examples"><h2>Worked examples</h2><p class="mut sm">Try each one on paper first, then reveal one step at a time.</p><div class="exs"></div></section>' : ''}
  ${has.mistakes ? `<section id="s-mistakes"><h2>Common mistakes</h2><ul class="mis">${arr(L2.mistakes).map((m) => `<li><div class="md"><b>${mdi(m.mistake)}</b></div><div class="md mut">${md(m.fix)}</div></li>`).join('')}</ul></section>` : ''}
  ${has.precise ? `<section id="s-precise"><h2>The precise version</h2><div class="md">${arr(L2.academic).map((p) => md(p)).join('')}</div></section>` : ''}
  ${L2.notes ? `<div class="note md" style="margin-bottom:30px"><b>Notes from the AI</b> ${md(L2.notes)}</div>` : ''}
  ${has.check ? `<section id="s-check"><h2>Check yourself</h2><p class="mut sm">${has.check === 1 ? 'A right answer marks' : 'Two right answers mark'} the lesson as done. Mastery grows only with practice.${L2.unchecked ? ' These answers could not be double-checked: compare them with your source.' : ''}</p><div class="chk"></div></section>` : ''}
  <div class="srch"></div>
  <div class="lend row"><a class="btn" href="#practice-${c.id}-${l.id}">Practise this lesson</a><button class="btn gh" data-a="cards">Make flashcards</button><button class="btn gh" data-a="regen">Rewrite this lesson</button><span class="xs mut">Written by ${esc(L2.model || 'AI')}</span></div>
  <nav class="pn">${prev ? `<a href="#lesson-${c.id}-${prev.id}"><span class="mut sm">Previous</span>${esc(prev.title)}</a>` : '<span></span>'}${next ? `<a class="r" href="#lesson-${c.id}-${next.id}"><span class="mut sm">Next</span>${esc(next.title)}</a>` : ''}</nav>`;
  $('.srch', body).append(sourcesEl(L2.sources)); wireCites(body, L2.sources);
  $('.secnav', body).onclick = (e) => { const a = e.target.closest('a'); if (a) { e.preventDefault(); $('#s-' + a.dataset.s, body)?.scrollIntoView({ behavior: 'smooth' }); } };
  arr(L2.formulas).forEach((f) => $('.fs', body).append(formulaEl(f, L2.sources)));
  if (has.visual) $('.vh', body).append(vizEl(L2.visual));
  arr(L2.examples).forEach((x, i) => $('.exs', body).append(exampleEl(x, i)));
  const res = {};
  arr(L2.check).forEach((q, i) => { const nq = normQ({ type: 'mcq', q: q.q, options: q.options, answer: q.answer, solution: q.why ? [q.why] : [] }); if (!nq) return; $('.chk', body).append(qCard(nq, { onResult: async (r, a, meta) => { res[i] = r.correct; record(c.id, l.id, nq, r, a, meta, 'check'); if (Object.values(res).filter(Boolean).length >= Math.min(2, has.check) && c.progress[l.id]?.status !== 'done') { c.progress[l.id] = { ...(c.progress[l.id] || {}), status: 'done' }; await api(`/courses/${c.id}/progress/${l.id}`, { method: 'PUT', body: c.progress[l.id] }); toast('Lesson done. Practise it to build mastery.'); } } }).el); });
  body.onclick = async (e) => { const b = e.target.closest('button[data-a]'); if (!b) return;
    if (b.dataset.a === 'cards') { b.disabled = true; try { const r = await api('/flashcards/generate', { body: { courseId: c.id, lessonId: l.id, n: 12 } }); toast(`${r.created} flashcards added to your review.`); } catch (err) { toast(err.message); } b.disabled = false; }
    if (b.dataset.a === 'regen' && await ask('Rewrite this lesson with the course\u2019s current level and style? The current version is replaced.', 'Rewrite')) { const { job } = await api(`/courses/${c.id}/lessons/${l.id}/generate`, { body: {} }); body.innerHTML = spinner('Rewriting the lesson…'); try { await waitJob(job); route(); } catch (err) { body.replaceChildren(errBox(err, route)); } } };
}
function formulaEl(f, sources) {
  const el = h(`<div class="fm"><div class="row fmh"><h4>${mdi(f.name || 'Formula')}</h4><span class="sp"></span>${f.from_sources ? `<span class="pill src">from your sources${f.cite ? ' · ' + esc(f.cite) : ''}</span>` : '<span class="pill">added explanation</span>'}</div><div class="mdisp fmx">${tex(f.latex || '', true)}</div><div class="md">${md(f.meaning)}</div>${(f.vars || []).length ? `<table class="vars"><tbody>${f.vars.map((v) => `<tr><td>${tex(v.sym || '', false)}</td><td>${mdi(v.meaning)}</td></tr>`).join('')}</tbody></table>` : ''}${(f.assumptions || []).length ? `<p class="sm"><span class="mut">Assumes:</span> ${f.assumptions.map(mdi).join('; ')}</p>` : ''}${(f.derivation || []).length ? `<details><summary>Where it comes from</summary><ol class="steps">${f.derivation.map((s) => `<li class="md">${md(s)}</li>`).join('')}</ol></details>` : ''}<div class="calc"></div></div>`);
  const k = f.calc;
  if (k && k.expr && window.math) { try { const node = math.parse(String(k.expr)); const ins = (k.inputs || []).filter((i) => /^[a-zA-Z]\w*$/.test(i.name)); const cc = h(`<div class="cc"><b class="sm">Try it with your own numbers</b><div class="ci">${ins.map((i) => `<label><span>${tex(i.name, false)} <span class="mut sm">${mdi(i.label || '')}</span></span><input type="number" step="any" value="${+i.value || 0}" data-n="${esc(i.name)}"></label>`).join('')}</div><div class="cr"></div></div>`);
    const upd = () => { const sc = {}; $$('input', cc).forEach((x) => sc[x.dataset.n] = +x.value); let res; try { res = node.evaluate(sc); } catch { res = NaN; } const sub = node.transform((n) => n.isSymbolNode && n.name in sc ? new math.ConstantNode(sc[n.name]) : n); let t2 = ''; try { t2 = sub.toTex(); } catch {} $('.cr', cc).innerHTML = `<div class="mdisp">${tex(t2 + ' = ' + (typeof res === 'number' ? L.fmt(res) : '?'), true)}</div>${k.result ? `<span class="mut sm">${mdi(k.result)}</span>` : ''}`; };
    cc.oninput = upd; upd(); $('.calc', el).append(cc); } catch {} }
  wireCites(el, sources);
  return el;
}
function exampleEl(x, i) {
  const steps = Array.isArray(x.steps) ? x.steps : []; let n = 0;
  const el = h(`<div class="ex"><div class="row"><h4>Example ${i + 1}${x.title ? ': ' + mdi(x.title) : ''}</h4><span class="sp"></span>${x.level ? `<span class="pill">${esc(x.level)}</span>` : ''}</div><div class="md">${md(x.problem)}</div><ol class="steps"></ol><div class="ans md" hidden><b>Answer:</b> ${mdi(x.answer)}</div><div class="row exb"><button class="btn sm" data-a="one">Show the first step</button><button class="btn sm gh" data-a="all">Show the whole solution</button></div></div>`);
  const ol = $('ol', el), ans = $('.ans', el), one = $('[data-a=one]', el);
  const step = () => { if (n < steps.length) { ol.append(h(`<li class="md">${md(steps[n])}</li>`)); n++; } if (n >= steps.length) { ans.hidden = false; $('.exb', el)?.remove(); } else one.textContent = 'Show the next step'; };
  el.onclick = (e) => { const a = e.target.closest('button')?.dataset.a; if (a === 'one') step(); if (a === 'all') { while (n < steps.length) step(); ans.hidden = false; $('.exb', el)?.remove(); } };
  if (!steps.length) { ans.hidden = false; $('.exb', el).remove(); }
  return el;
}
function record(cid, lid, q, r, a, meta = {}, source) {
  return api('/attempts', { body: { courseId: cid, lessonId: lid, concept: r.misconception || q.concept || null, correct: !!r.correct, ms: meta.ms, confidence: meta.confidence, source, question: q, answer: L.shown(q, a) } }).then(refreshSide).catch(() => {});
}
L.record = record;

// ---------- tutor ----------
const ACTS = [['Explain this', 'Explain the main idea of this lesson clearly, step by step.'], ['Simplify', 'Explain it again more simply, with a different everyday analogy and no jargon.'], ['Another example', 'Give me another fully worked example, different from the lesson\u2019s, with every step.'], ['Show the math', 'Show the mathematics: derive the key formula step by step and define every symbol.'], ['Make a diagram', 'Show me this visually: include a visual block with an interactive graph or diagram and tell me what to look at.'], ['Compare concepts', 'Compare this concept with the most easily confused related concept: similarities, differences, when to use which.'], ['Challenge me', 'Challenge my understanding with one hard question. Wait for my answer.'], ['Find my misunderstanding', 'Ask me to explain the idea in my own words, then find the gaps in my understanding.'], ['Practice question', 'Give me one exam-style practice question. Wait for my answer before showing the solution.']];
const MODES = [['explain', 'Explain'], ['socratic', 'Socratic'], ['examiner', 'Oral exam'], ['teachback', 'Teach-back'], ['debate', 'Two perspectives'], ['concept', 'Three explanations']];
async function chatUI(el, chat, o = {}) {
  el.innerHTML = `<div class="chat"><div class="chat-h row"><select class="mode" aria-label="Tutor mode">${opts(MODES, chat.mode)}</select>${o.compact ? '' : `<span class="mut sm">${chat.course_id ? 'Uses this course\u2019s sources' : 'Searches your whole library'}</span>`}</div><div class="chips acts">${ACTS.map((a, i) => `<button class="chip" data-i="${i}">${a[0]}</button>`).join('')}</div><div class="msgs" aria-live="polite"></div><form class="askf"><label class="sr" for="tq${chat.id}">Your question</label><textarea id="tq${chat.id}" rows="2" placeholder="Ask anything. Shift+Enter for a new line."></textarea><button class="btn">Ask</button></form></div>`;
  const msgs = $('.msgs', el), ta = $('textarea', el);
  const bubble = (m) => { const b = h(`<div class="msg ${m.role === 'user' ? 'me' : 'ai'}">${m.selection ? `<blockquote class="sm">${esc(m.selection.slice(0, 400))}${m.loc ? ' · ' + esc(m.loc) : ''}</blockquote>` : ''}<div class="md"></div><div class="mv"></div></div>`); const txt = String(m.text); const vm = txt.match(/```visual\s*([\s\S]*?)```/); $('.md', b).innerHTML = md(txt.replace(/```visual[\s\S]*?(```|$)/, '')); if (vm) { try { $('.mv', b).append(vizEl(JSON.parse(vm[1].replace(/\\(?![\\"/bfnrtu])/g, '\\\\')))); } catch {} } if (m.role !== 'user') { b.append(sourcesEl(m.sources)); wireCites(b, m.sources); b.append(h(`<p class="xs mut" style="margin:6px 0 0">${esc(m.model || '')}${m.fallbacks?.length ? ` · fallback after ${m.fallbacks.map((f) => f.model + ' (' + f.reason + ')').join(', ')}` : ''}</p>`)); } msgs.append(b); return b; };
  chat.messages.forEach(bubble);
  if (!chat.messages.length) msgs.append(h(`<p class="mut sm">Pick a button above or ask your own question. Answers cite your sources as S1, S2.</p>`));
  msgs.scrollTop = msgs.scrollHeight;
  let busy = false;
  async function send(text, extra = {}) {
    if (busy || !text.trim()) return; busy = true; $('.msgs>p.mut', el)?.remove();
    bubble({ role: 'user', text: extra.label || text, selection: extra.selection, loc: extra.loc });
    const wait = h(`<div class="msg ai">${spinner('Thinking…')}</div>`); msgs.append(wait); wait.scrollIntoView({ block: 'nearest' });
    try { const m = await api(`/chats/${chat.id}/message`, { body: { text, selection: extra.selection, loc: extra.loc, docId: extra.docId } }); wait.remove(); bubble(m).scrollIntoView({ block: 'nearest' }); }
    catch (e) { wait.replaceChildren(errBox(e)); }
    busy = false;
  }
  el.onclick = (e) => { const b = e.target.closest('.acts .chip'); if (b) { const a = ACTS[+b.dataset.i]; send(a[1], { label: a[0] }); } };
  $('.mode', el).onchange = async (e) => { chat.mode = e.target.value; await api('/chats/' + chat.id, { method: 'PATCH', body: { mode: chat.mode } }); toast('Mode: ' + e.target.selectedOptions[0].text); };
  $('form', el).onsubmit = (e) => { e.preventDefault(); const q = ta.value; ta.value = ''; send(q); };
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('form', el).requestSubmit(); } };
  const pend = JSON.parse(sessionStorage.getItem('lumen-pending') || 'null');
  if (pend && pend.chat === chat.id) { sessionStorage.removeItem('lumen-pending'); send('Explain this passage to me. What does it say and what do I need to understand to follow it?', { label: 'Explain this passage', selection: pend.selection, loc: pend.loc, docId: pend.docId }); }
}
async function tutorPanel(el, c, l) {
  const list = await api('/chats'); let ch = list.find((x) => x.course_id === c.id && x.lesson_id === l.id);
  if (!ch) ch = await api('/chats', { body: { courseId: c.id, lessonId: l.id, title: l.title } });
  const chat = await api('/chats/' + ch.id);
  el.innerHTML = '<h3>Tutor<span class="mut sm" style="font-family:var(--sans);font-weight:400"> for this lesson</span></h3>'; const box = h('<div></div>'); el.append(box); chatUI(box, chat, { compact: true });
}
V.tutor = async (chatId) => {
  const t = S.tok; const [list, courses] = await Promise.all([api('/chats'), api('/courses')]); if (!still(t)) return;
  main.innerHTML = ph('AI tutor', 'Ask about anything in your library. Conversations are saved, so you can come back to them.', '', `<select id="tc" aria-label="Course context"><option value="">Whole library</option>${courses.map((c) => `<option value="${c.id}">${esc(c.title)}</option>`).join('')}</select><button class="btn" data-a="new">New conversation</button>`) +
    `<div class="tutg"><nav class="chl">${list.map((c) => `<a href="#tutor-${c.id}" ${c.id === chatId ? 'aria-current="page"' : ''}><b>${esc(c.title)}</b><span class="mut xs">${new Date(c.updated).toLocaleDateString()} · ${c.n || 0} messages · ${esc(MODES.find((m) => m[0] === c.mode)?.[1] || '')}</span></a>`).join('') || '<p class="mut sm">No conversations yet.</p>'}</nav><section class="chatw panel"></section></div>`;
  main.querySelector('[data-a=new]').onclick = async () => { const c = await api('/chats', { body: { courseId: $('#tc').value || null } }); location.hash = 'tutor-' + c.id; };
  const w = $('.chatw', main);
  if (!chatId) { w.innerHTML = empty('Start a new conversation, or pick one on the left.', '', 'think'); return; }
  const chat = await api('/chats/' + chatId); if (!still(t)) return;
  w.innerHTML = `<div class="row" style="margin-bottom:8px"><h3 style="flex:1">${esc(chat.title)}</h3><button class="btn sm danger" data-a="del">Delete</button></div><div class="cbox"></div>`;
  chatUI($('.cbox', w), chat);
  $('[data-a=del]', w).onclick = async () => { if (await ask('Delete this conversation?', 'Delete', true)) { await api('/chats/' + chatId, { method: 'DELETE' }); location.hash = 'tutor'; } };
};

// ---------- practice ----------
const queues = {};
V.practice = async (cid, lid) => {
  const t = S.tok;
  if (!cid) {
    const cs = await api('/courses'); if (!still(t)) return;
    const last = JSON.parse(localStorage.getItem('lumen-last') || 'null');
    main.innerHTML = ph('Practice lab', 'Questions adapt to you: three right in a row moves you up a level, two wrong in a row moves you down.') + (cs.length ? `<div class="grid g3">${cs.map((c) => `<a class="ccard" href="#course-${c.id}"><b>${esc(c.title)}</b><span class="mut sm">Open the course and choose a lesson to practise.</span></a>`).join('')}</div>${last ? `<p style="margin-top:18px"><a class="btn" href="#practice-${last.cid}-${last.lid}">Practise the last lesson you opened</a></p>` : ''}` : empty('Build a course first.', '<a class="btn" href="#library">Go to the library</a>'));
    return;
  }
  const c = await api('/courses/' + cid); if (!still(t)) return;
  const l = allL(c).find((x) => x.id === lid); if (!l) return;
  const key = cid + '-' + lid; const Q = queues[key] ||= { list: [], seen: [] };
  const P = () => { const p = c.progress[lid] ||= { status: 'started' }; p.level = Math.min(4, Math.max(1, +p.level || 1)); p.streak ||= 0; p.wrongRun ||= 0; return p; };
  main.innerHTML = ph(l.title, 'Practice', `<a href="#course-${cid}">${esc(c.title)}</a>`, `<span class="seg"><a href="#lesson-${cid}-${lid}">Learn</a><a aria-current="page" href="#practice-${cid}-${lid}">Practice</a></span>`) + '<section class="panel lvlbar"><div class="lvs"></div></section><div class="pq"></div>';
  const head = () => { const p = P(); const m = c.mastery[lid]; $('.lvs', main).innerHTML = LV.map((n, i) => `<span class="lvp ${i + 1 === (p.level || 1) ? 'on' : i + 1 < (p.level || 1) ? 'past' : ''}">${n}</span>`).join('<i></i>') + `<span class="mut sm st">${m ? `${m.right} right, ${m.wrong} wrong · mastery ${Math.round(m.mastery * 100)}%` : 'No answers yet'}</span>`; };
  head();
  const pq = $('.pq', main);
  async function more() { const p = P(); pq.innerHTML = `<section class="panel">${spinner(`Writing ${LV[p.level - 1].toLowerCase()} questions from your sources…`)}</section>`; try { const r = await api('/practice/questions', { body: { courseId: cid, lessonId: lid, level: p.level || 1, n: 5, avoid: Q.seen } }); const qs = r.questions.map((q) => normQ(q, { levelName: LV[(p.level || 1) - 1], sources: r.sources })).filter(Boolean); if (!qs.length) throw new Error('No usable questions came back. Try again.'); Q.list.push(...qs); if (still(t)) show(); } catch (e) { if (still(t)) pq.replaceChildren(errBox(e, more)); } }
  function show() {
    const p = P(); while (Q.list.length && Q.list[0].levelName !== LV[(p.level || 1) - 1]) Q.list.shift();
    if (!Q.list.length) { pq.innerHTML = `<section class="panel withpic">${pic('think')}<div><h3>Practise “${esc(l.title)}”</h3><p class="mut">Five questions at the ${LV[(p.level || 1) - 1].toLowerCase()} level, built from your sources and your recent mistakes.</p><button class="btn">Give me questions</button></div></section>`; $('button', pq).onclick = more; return; }
    const q = Q.list[0]; Q.seen.push(q.q.slice(0, 120));
    const card = qCard(q, { onResult: async (r, a, meta) => { Q.list.shift(); const p2 = P(); let mv = ''; if (r.correct) { p2.streak = (p2.streak || 0) + 1; p2.wrongRun = 0; if (p2.streak >= 3 && (p2.level || 1) < 4) { p2.level = (p2.level || 1) + 1; p2.streak = 0; mv = 'up'; } } else { p2.streak = 0; p2.wrongRun = (p2.wrongRun || 0) + 1; if (p2.wrongRun >= 2 && (p2.level || 1) > 1) { p2.level--; p2.wrongRun = 0; mv = 'down'; } } await api(`/courses/${cid}/progress/${lid}`, { method: 'PUT', body: p2 }); await record(cid, lid, q, r, a, meta, 'practice'); const cc = await api('/courses/' + cid); c.mastery = cc.mastery; head(); if (mv) toast(mv === 'up' ? `Level up: ${LV[p2.level - 1]}.` : `Back to ${LV[p2.level - 1]} for a moment.`); },
      onNext: show, onSimilar: async () => { pq.innerHTML = spinner('Writing a similar question…'); try { const r = await api('/practice/questions', { body: { courseId: cid, lessonId: lid, level: P().level || 1, n: 1, avoid: [...Q.seen, 'Same concept as: ' + q.q.slice(0, 200)] } }); Q.list.unshift(...r.questions.map((x) => normQ(x, { levelName: q.levelName })).filter(Boolean)); show(); } catch (e) { pq.replaceChildren(errBox(e, show)); } } });
    pq.innerHTML = `<p class="mut sm">Question ${Q.seen.length} · ${Q.list.length - 1} more in this set</p>`; pq.append(card.el);
    if (q.sources?.length) { pq.append(sourcesEl(q.sources)); wireCites(card.el, q.sources); }
  }
  show();
};

// ---------- exam center ----------
V.exams = async (cid) => {
  const t = S.tok; const cs = await api('/courses'); if (!still(t)) return;
  if (!cs.length) { main.innerHTML = ph('Exam center', '') + empty('Build a course first.'); return; }
  let c = await api('/courses/' + (cid || cs[0].id));
  main.innerHTML = ph('Exam center', 'Timed quizzes and full exams from your sources. You see solutions and a report after you submit.') + '<section class="panel qset"></section><div class="qrun"></div>';
  const set = $('.qset', main);
  const presets = [['Quick quiz', 5, 'mixed', 10], ['Topic test', 10, 'mixed', 25], ['Full exam', 20, 'exam', 90]];
  const draw = () => { const ls = allL(c); set.innerHTML = `<div class="grid g4"><label><span class="f">Course</span><select id="qc">${cs.map((x) => `<option value="${x.id}" ${x.id === c.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></label><label><span class="f">Questions</span><select id="qn">${[5, 10, 15, 20, 30].map((n) => `<option>${n}</option>`).join('')}</select></label><label><span class="f">Difficulty</span><select id="qd"><option value="mixed">Rising</option><option value="1">Beginner</option><option value="2">Intermediate</option><option value="3">Advanced</option><option value="4">Expert</option><option value="exam">Like a real exam</option></select></label><label><span class="f">Time</span><select id="qt"><option value="0">No limit</option>${[10, 15, 20, 25, 30, 45, 60, 90, 120].map((m) => `<option value="${m}" ${m === 10 ? 'selected' : ''}>${m} minutes</option>`).join('')}</select></label></div>
    <div class="chips" style="margin:14px 0">${presets.map((p, i) => `<button class="chip" data-p="${i}">${p[0]} · ${p[1]} questions · ${p[3]} min</button>`).join('')}</div>
    <fieldset class="lsel"><legend class="f">Lessons <button class="lnk" type="button" data-s="all">all</button> <button class="lnk" type="button" data-s="none">none</button> <button class="lnk" type="button" data-s="weak">my weak ones</button></legend><div class="lsg">${ls.map((l) => `<label class="ck"><input type="checkbox" value="${l.id}" checked> ${esc(l.title)}</label>`).join('')}</div></fieldset><button class="btn" id="qgo" style="margin-top:14px">Create the exam</button><div id="qmsg"></div>`;
    $('#qc', set).onchange = async (e) => { c = await api('/courses/' + e.target.value); draw(); }; };
  draw();
  set.onclick = (e) => { const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.p) { const p = presets[+b.dataset.p]; $('#qn').value = p[1]; $('#qd').value = p[2]; $('#qt').value = p[3]; $$('[data-p]', set).forEach((x) => x.setAttribute('aria-pressed', x === b)); }
    if (b.dataset.s) $$('.lsg input', set).forEach((x) => { x.checked = b.dataset.s === 'all' ? true : b.dataset.s === 'none' ? false : (c.mastery[x.value]?.mastery ?? 1) < 0.7; });
    if (b.id === 'qgo') go(); };
  async function go() {
    const ids = $$('.lsg input:checked', set).map((x) => x.value); if (!ids.length) { toast('Choose at least one lesson.'); return; }
    const mins = +$('#qt').value; $('#qgo').disabled = true; $('#qmsg').innerHTML = spinner('Writing your exam from the sources…');
    try { const r = await api('/quiz', { body: { courseId: c.id, lessonIds: ids, n: +$('#qn').value, difficulty: $('#qd').value } }); const qs = r.questions.map((q) => normQ(q, { lesson: ids.includes(q.lesson) ? q.lesson : ids[0] })).filter(Boolean); if (!qs.length) throw new Error('No usable questions came back.'); run(qs, mins, r.sources); }
    catch (e) { $('#qmsg').replaceChildren(errBox(e)); $('#qgo').disabled = false; }
  }
  function run(qs, mins, sources) {
    const t2 = S.tok; set.hidden = true; const r = $('.qrun', main);
    r.innerHTML = `<div class="qtop panel"><b>${qs.length} questions</b><span class="tm mono"></span><span class="mut sm ansd"></span><span class="sp"></span><button class="btn sm" data-a="sub">Submit</button></div><div class="qlist"></div><div class="row" style="margin-top:16px"><button class="btn" data-a="sub">Submit answers</button></div>`;
    const ls = allL(c); const cards = qs.map((q, i) => qCard(q, { mode: 'exam', tag: `Question ${i + 1} · ${ls.find((l) => l.id === q.lesson)?.title || ''}`, onChange: () => cnt() }));
    cards.forEach((x) => $('.qlist', r).append(x.el));
    const cnt = () => { $('.ansd', r).textContent = `${cards.filter((x) => { const a = x.get(); return a != null && a !== '' && !(Array.isArray(a) && a.every((y) => !y)); }).length} answered`; }; cnt();
    const end = mins ? Date.now() + mins * 60000 : 0; let tid = 0;
    if (end) { const tick = () => { if (!still(t2)) { clearInterval(tid); return; } const s = Math.max(0, Math.round((end - Date.now()) / 1000)); $('.tm', r).textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`; $('.tm', r).classList.toggle('low', s < 60); if (s <= 0) { clearInterval(tid); toast('Time is up. Your answers were submitted.'); submit(); } }; tick(); tid = setInterval(tick, 1000); }
    let done = false; r.onclick = (e) => { if (e.target.closest('[data-a=sub]')) submit(); };
    async function submit() {
      if (done) return; done = true; clearInterval(tid); $$('[data-a=sub]', r).forEach((b) => b.disabled = true); $('.tm', r).textContent = 'Grading…';
      const res = []; for (const x of cards) { const a = x.get(); let g; try { g = a == null || a === '' ? { correct: false, feedback: 'Not answered.' } : await L.grade(x.q, a); } catch (e) { g = { correct: false, feedback: 'Could not be graded: ' + e.message }; } if (g.unreadable) g.correct = false; x.show(g); res.push({ q: x.q, g }); record(c.id, x.q.lesson, x.q, g, a, { ms: x.ms() / cards.length }, 'exam'); }
      if (!still(t2)) return; $('.tm', r).textContent = 'Graded'; report(r, res, sources);
    }
  }
  function report(r, res, sources) {
    const ls = allL(c); const ok = res.filter((x) => x.g.correct).length; const pct = Math.round(100 * ok / res.length);
    const per = {}; res.forEach((x) => { const p = per[x.q.lesson] ||= [0, 0]; p[1]++; if (x.g.correct) p[0]++; });
    const freq = {}; res.filter((x) => !x.g.correct).map((x) => x.g.misconception || x.q.concept).filter(Boolean).forEach((m) => freq[m] = (freq[m] || 0) + 1);
    const title = (id) => ls.find((l) => l.id === id)?.title || id;
    const rep = h(`<section class="panel rep"><div class="rs"><b>${pct}%</b><span>${ok} of ${res.length} correct</span></div><div class="grid g2"><div><h4>By lesson</h4><div class="bars">${Object.entries(per).map(([lid, p]) => `<div class="br"><span>${esc(title(lid))}</span><div><i style="width:${Math.max(1, 100 * p[0] / p[1])}%"></i></div><b>${p[0]}/${p[1]}</b></div>`).join('')}</div></div><div><h4>Mastered</h4><p class="mut">${Object.entries(per).filter(([, p]) => p[0] / p[1] >= 0.8).map(([l]) => esc(title(l))).join(', ') || 'None yet'}</p><h4>Needs work</h4><p>${Object.entries(per).filter(([, p]) => p[0] / p[1] < 0.8).map(([l]) => `<a href="#lesson-${c.id}-${l}">${esc(title(l))}</a>`).join(', ') || '<span class="mut">Nothing. Well done.</span>'}</p>${Object.keys(freq).length ? `<h4>Most frequent mistakes</h4><ul>${Object.entries(freq).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([m, n]) => `<li>${mdi(m)}${n > 1 ? ` <span class="mut">(${n}×)</span>` : ''}</li>`).join('')}</ul>` : ''}</div></div><div class="adv">${res.length - ok ? spinner('Writing your study plan…') : ''}</div><p class="xs mut">Missed questions were added to your review deck.</p></section>`);
    r.prepend(rep); rep.append(sourcesEl(sources)); rep.scrollIntoView();
    if (res.length - ok) api('/ai/study-plan', { body: { course: c.title, pct, per: Object.entries(per).map(([l, p]) => `${title(l)}: ${p[0]}/${p[1]}`).join('; '), missed: res.filter((x) => !x.g.correct).map((x) => `[${x.q.concept || ''}] ${x.q.q.slice(0, 140)}`).join(' | ') } }).then((tt) => { $('.adv', rep).innerHTML = `<h4>Next steps</h4><div class="md">${md(tt.text)}</div>`; }).catch((e) => { $('.adv', rep).replaceChildren(errBox(e)); });
  }
};

// ---------- review ----------
V.review = async () => {
  const t = S.tok; const cards = await api('/cards?due=1'); const all = await api('/cards'); if (!still(t)) return;
  main.innerHTML = ph('Review', 'Questions you missed and flashcards come back after 1, 3, 7, 16, 35 and 80 days. Get one right and it waits longer.', '', `<a class="btn gh" href="#flashcards">Flashcard studio</a>`) + `<div class="figs">${[[cards.length, 'due now'], [all.length, 'in your deck'], [all.filter((k) => k.box >= 3).length, 'well learned']].map(([v, l]) => `<div class="fig"><b>${v}</b><span>${l}</span></div>`).join('')}</div><div class="rq"></div>`;
  const rq = $('.rq', main); let list = L.shuffle(cards), n = 0, ok = 0;
  const next = () => {
    if (!list.length) { rq.innerHTML = `<section class="panel withpic">${pic(n ? 'happy' : 'cat-sleep')}<div><h3>${n ? `Done: ${ok} of ${n} right` : 'Nothing to review right now'}</h3><p class="mut">${all.length ? 'New reviews appear here when they are due.' : 'Missed questions and flashcards will appear here.'}</p></div></section>`; refreshSide(); return; }
    const k = list.shift();
    if (k.kind === 'flash') { const el = h(`<section class="panel flash"><p class="mut sm">${esc(k.data.deck || 'Flashcard')} · box ${k.box + 1}</p><div class="md big">${md(k.data.front)}</div><div class="back md" hidden>${md(k.data.back)}</div><div class="row fb2"><button class="btn" data-a="flip">Show answer</button></div></section>`); rq.replaceChildren(el);
      el.onclick = async (e) => { const a = e.target.closest('button')?.dataset.a; if (a === 'flip') { $('.back', el).hidden = false; $('.fb2', el).innerHTML = '<button class="btn gh" data-a="no">I didn\u2019t know it</button><button class="btn" data-a="yes">I knew it</button>'; } if (a === 'yes' || a === 'no') { n++; if (a === 'yes') ok++; await api(`/cards/${k.id}/review`, { body: { correct: a === 'yes' } }); api('/attempts', { body: { courseId: k.course_id, lessonId: k.lesson_id, concept: k.data.concept, correct: a === 'yes', source: 'flashcard' } }); next(); } }; return; }
    const q = normQ(k.data); if (!q) { next(); return; }
    rq.replaceChildren(qCard(q, { tag: `box ${k.box + 1}`, onResult: async (r, a, meta) => { n++; if (r.correct) ok++; await api(`/cards/${k.id}/review`, { body: { correct: r.correct } }); record(k.course_id, k.lesson_id, q, r, a, meta, 'review'); }, onNext: next, nextLabel: list.length ? 'Next' : 'Finish' }).el);
  };
  next();
};

// ---------- knowledge map ----------
V.map = async (cid) => {
  const t = S.tok; const cs = await api('/courses'); if (!still(t)) return;
  if (!cs.length) { main.innerHTML = ph('Knowledge map', '') + empty('Build a course to see its map.'); return; }
  const g = await api(`/courses/${cid || cs[0].id}/graph`); if (!still(t)) return;
  main.innerHTML = ph('Knowledge map', 'Concepts in learning order, linked by what depends on what. Colour shows mastery measured from your answers.', '', `<select id="mc">${cs.map((c) => `<option value="${c.id}" ${c.id === (cid || cs[0].id) ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>`) + '<section class="panel"><div class="kmap scroll"></div><div class="row xs mut" style="margin-top:10px"><span class="lg n">not practised</span><span class="lg w">under 50%</span><span class="lg m">50–80%</span><span class="lg s">80% and above</span><span>dashed: prerequisite lesson</span></div></section><div class="mrec"></div>';
  $('#mc').onchange = (e) => { location.hash = 'map-' + e.target.value; };
  const mods = [...new Set(g.nodes.map((n) => n.module))]; const colW = 230, rowH = 74;
  const pos = {}; mods.forEach((m, ci) => g.nodes.filter((n) => n.module === m).forEach((n, ri) => pos[n.id] = { x: 20 + ci * colW, y: 30 + ri * rowH }));
  const W = 40 + mods.length * colW, H = 60 + Math.max(...mods.map((m) => g.nodes.filter((n) => n.module === m).length)) * rowH;
  const cls = (n) => n.mastery == null ? 'n' : n.mastery < 0.5 ? 'w' : n.mastery < 0.8 ? 'm' : 's';
  const wrapT = (s) => { const w = s.split(' '); const out = ['']; for (const x of w) { if ((out[out.length - 1] + ' ' + x).length > 24 && out[out.length - 1]) out.push(x); else out[out.length - 1] += (out[out.length - 1] ? ' ' : '') + x; } return out.slice(0, 2); };
  $('.kmap', main).innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Knowledge map of ${esc(g.title)}">${g.edges.map(([a, b]) => { const p = pos[a], q = pos[b]; if (!p || !q) return ''; const x1 = p.x + 190, y1 = p.y + 24, x2 = q.x, y2 = q.y + 24; const same = p.x === q.x; return same ? `<path class="ed" d="M${p.x + 14} ${p.y + 48} L${q.x + 14} ${q.y}"/>` : `<path class="ed dash" d="M${x1} ${y1} C${x1 + 30} ${y1} ${x2 - 30} ${y2} ${x2} ${y2}"/>`; }).join('')}
  ${g.nodes.map((n) => `<a href="#lesson-${cid || cs[0].id}-${n.id}"><g class="nd ${cls(n)} ${n.kind}" transform="translate(${pos[n.id].x} ${pos[n.id].y})"><rect width="190" height="48" rx="4"/>${wrapT(n.title).map((l, i, a) => `<text x="12" y="${a.length > 1 ? 20 + i * 15 : 28}">${esc(l)}</text>`).join('')}${n.status === 'done' ? '<circle cx="180" cy="10" r="3.5" class="dn"/>' : ''}</g></a>`).join('')}</svg>`;
  const rec = [...new Set(g.nodes.filter((n) => n.mastery != null && n.mastery < 0.6).slice(0, 2).concat(g.nodes.filter((n) => n.status !== 'done' && n.status !== 'skipped').slice(0, 1)))];
  $('.mrec', main).innerHTML = rec.length ? `<section class="panel" style="margin-top:18px"><h3>Recommended next</h3><ul class="rec">${rec.map((n) => `<li><a href="#${n.mastery != null && n.mastery < 0.6 ? 'practice' : 'lesson'}-${cid || cs[0].id}-${n.id}">${esc(n.title)}</a><span class="mut xs">${n.mastery != null && n.mastery < 0.6 ? 'weak: practise it' : 'next in order'}</span></li>`).join('')}</ul></section>` : '';
};

// ---------- notes ----------
V.notes = async (nid) => {
  const t = S.tok; const list = await api('/notes'); if (!still(t)) return;
  const cur = list.find((n) => n.id === nid) || list[0];
  main.innerHTML = ph('Notes', 'Your own notes, with Markdown and $math$. Notes linked to a lesson are given to the tutor as context.', '', '<button class="btn" data-a="new">New note</button>') + `<div class="tutg"><nav class="chl">${list.map((n) => `<a href="#notes-${n.id}" ${n.id === cur?.id ? 'aria-current="page"' : ''}><b>${esc(n.title)}</b><span class="mut xs">${new Date(n.updated).toLocaleDateString()}</span></a>`).join('') || '<p class="mut sm">No notes yet.</p>'}</nav><section class="panel ned">${cur ? `<input id="nt2" value="${esc(cur.title)}" aria-label="Title" class="ntitle"><div class="grid g2"><textarea id="nb" aria-label="Note" style="min-height:380px">${esc(cur.body)}</textarea><div class="md npv"></div></div><div class="row" style="margin-top:10px"><span class="mut xs" id="nsv"></span><span class="sp"></span>${cur.doc_id ? `<a class="btn sm gh" href="#reader-${cur.doc_id}-${encodeURIComponent(cur.loc || '')}">Open source</a>` : ''}<button class="btn sm danger" data-a="del">Delete</button></div>` : empty('Write your first note.', '', 'pen')}</section></div>`;
  main.onclick = async (e) => { const a = e.target.closest('button')?.dataset.a; if (a === 'new') { const n = await api('/notes', { body: { title: 'Untitled note', body: '' } }); location.hash = 'notes-' + n.id; } if (a === 'del' && await ask('Delete this note?', 'Delete', true)) { await api('/notes/' + cur.id, { method: 'DELETE' }); location.hash = 'notes'; } };
  if (!cur) return;
  const pv = () => { $('.npv', main).innerHTML = md($('#nb').value); }; pv(); let tm;
  main.oninput = () => { pv(); $('#nsv').textContent = 'Saving…'; clearTimeout(tm); tm = setTimeout(async () => { await api('/notes/' + cur.id, { method: 'PUT', body: { title: $('#nt2').value, body: $('#nb').value } }); $('#nsv').textContent = 'Saved'; }, 700); };
};

// ---------- settings ----------
V['settings-ai'] = async () => {
  const t = S.tok; const d = await api('/settings'); if (!still(t)) return; S.settings = d; const s = d.settings;
  const roleList = (r) => (s.roles[r]?.length ? s.roles[r] : d.roles[r].models);
  // What a model or provider can do right now: [text, colour of the pill].
  const provState = (p) => p.disabled ? ['disabled', ''] : p.state ? { running: ['running', 'ok'], 'model missing': [`running, but ${p.want} is not downloaded`, 'warn'], 'not running': ['not running (optional)', ''] }[p.state] : p.source === 'missing' ? ['no key', ''] : p.billing === 'paid' && !s.budget.paidEnabled ? ['paid, switched off', ''] : ['key saved', 'ok'];
  const modelState = (m, p) => p.disabled ? ['disabled', ''] : p.state && p.state !== 'running' ? [p.state, ''] : p.source === 'missing' ? ['no key', ''] : m.paid && !s.budget.paidEnabled ? ['paid, off', ''] : m.paid ? ['paid', 'warn'] : ['free', 'ok'];
  const pill = ([text, c]) => `<span class="pill ${c}">${esc(text)}</span>`;
  const BILL = { paid: 'paid per use', 'free-tier': 'free tier', mixed: 'free and paid models', local: 'runs on your computer' };
  main.innerHTML = ph('AI models and keys', 'ALAQSYBA talks to official APIs with keys you control. Your Claude or ChatGPT chat subscriptions are not used and not needed.', '<a href="#usage">Usage and costs</a>') +
  `<section class="panel"><h3>The three AIs</h3><p class="mut sm">Each task goes to the first model in its list that has a key and has not used up its free limit. If it fails, the next one is tried. Change the order with the arrows.</p><div class="grid g2 roles">${Object.entries(d.roles).map(([r, info]) => `<div class="role"><h4>${esc(info.label)}</h4><ol data-role="${r}">${roleList(r).map((k) => { const m = d.models.find((x) => x.key === k); const p = m && d.providers.find((x) => x.id === m.provider); return m ? `<li data-k="${esc(k)}"><span>${esc(m.label)}</span>${pill(modelState(m, p))}<button class="lnk" data-up aria-label="Move up">↑</button><button class="lnk" data-down aria-label="Move down">↓</button></li>` : ''; }).join('')}</ol></div>`).join('')}</div><p class="xs mut">ALAQSYBA Core (search, grading, scheduling, maths) is not generative AI and always works, with no keys.</p></section>
  <section class="panel" style="margin-top:18px"><h3>Providers</h3><div class="scroll"><table class="t"><thead><tr><th>Provider</th><th>Billing</th><th>Key</th><th>Status</th><th></th></tr></thead><tbody>${d.providers.filter((p) => p.id !== 'mock').map((p) => `<tr><td><b>${esc(p.name)}</b><div class="xs mut">${esc(p.note)}</div>${p.site ? `<a class="xs" href="${esc(p.site)}" target="_blank" rel="noopener">Get a key</a>` : ''}</td><td class="sm">${esc(BILL[p.billing] || p.billing)}${p.billing === 'free-tier' ? `<div><label class="xs"><input type="checkbox" data-bill="${p.id}" ${p.billingMode === 'paid' ? 'checked' : ''}> billing enabled on my account</label></div>` : ''}</td><td class="sm">${p.keyless ? '<span class="mut">not needed</span>' : p.source === 'yours' ? `yours ${esc(p.hint)}` : p.source === 'server' ? 'from server .env' : '<span class="mut">none</span>'}${p.keyless ? '' : `<div class="row" style="margin-top:6px;flex-wrap:nowrap"><input type="password" autocomplete="off" placeholder="Paste API key" data-key="${p.id}" style="min-width:150px"><button class="btn sm gh" data-save="${p.id}">Save</button>${p.source === 'yours' ? `<button class="btn sm danger" data-rm="${p.id}">Remove</button>` : ''}</div>`}</td><td class="sm">${!p.disabled && p.cooldowns.length ? p.cooldowns.map((c) => `<span class="pill warn">${esc(c.reason)} until ${new Date(c.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>`).join(' ') : pill(provState(p))}<div class="tres xs" data-tres="${p.id}"></div></td><td><div class="row" style="flex-wrap:nowrap"><button class="btn sm gh" data-test="${p.id}">Test</button><button class="btn sm gh" data-dis="${p.id}">${p.disabled ? 'Enable' : 'Disable'}</button></div></td></tr>`).join('')}</tbody></table></div><p class="xs mut">Keys are encrypted on the server and never sent back to the browser. Model list and prices last checked ${esc(d.registryChecked)}; edit <code>data/models.json</code> to change them.</p></section>
  <section class="panel" style="margin-top:18px"><h3>Budget and safety</h3><div class="grid g4"><label><span class="f">Max per day, USD</span><input type="number" step="0.1" min="0" id="bd" value="${s.budget.daily}"></label><label><span class="f">Max per month, USD</span><input type="number" step="1" min="0" id="bm" value="${s.budget.monthly}"></label><label><span class="f">Ask before a call above, USD</span><input type="number" step="0.01" min="0" id="bc" value="${s.budget.confirmAbove}"></label></div><label class="ck"><input type="checkbox" id="bp" ${s.budget.paidEnabled ? 'checked' : ''}> Allow paid models <span class="mut">(off: ALAQSYBA never spends money)</span></label><label class="ck"><input type="checkbox" id="bf" ${s.budget.preferFree ? 'checked' : ''}> Prefer free and local models when they can do the task</label><h4 style="margin-top:16px">Teaching defaults</h4><div class="grid g4"><label><span class="f">Level</span><select id="tl">${opts(LEVELS, s.teaching.level)}</select></label><label><span class="f">Style</span><select id="ts">${opts(STYLES, s.teaching.style)}</select></label></div><button class="btn" data-a="save" style="margin-top:16px">Save settings</button></section>
  <section class="panel flat" style="margin-top:18px"><h3>Where your data goes</h3><p class="sm mut">Files stay on this server. When an AI task runs, only the relevant excerpts (or, for scanned pages, images, audio and video, the file itself) are sent to the provider that runs the task. Local models through Ollama send nothing outside your computer. Google's free Gemini tier may use prompts to improve its products; enable billing on your Google account if that matters for your material.</p></section>`;
  const order = () => Object.fromEntries($$('[data-role]', main).map((ol) => [ol.dataset.role, $$('li', ol).map((li) => li.dataset.k)]));
  main.onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if ('up' in b.dataset || 'down' in b.dataset) { const li = b.closest('li'); if ('up' in b.dataset && li.previousElementSibling) li.parentNode.insertBefore(li, li.previousElementSibling); if ('down' in b.dataset && li.nextElementSibling) li.parentNode.insertBefore(li.nextElementSibling, li); await api('/settings', { method: 'PUT', body: { roles: order() } }); }
    if (b.dataset.save) { try { await api('/keys/' + b.dataset.save, { method: 'PUT', body: { key: $(`[data-key="${b.dataset.save}"]`).value } }); toast('Key saved.'); route(); refreshSide(); } catch (err) { toast(err.message); } }
    if (b.dataset.rm && await ask('Remove this key?', 'Remove', true)) { await api('/keys/' + b.dataset.rm, { method: 'DELETE' }); route(); refreshSide(); }
    if (b.dataset.test) { const out = $(`[data-tres="${b.dataset.test}"]`); out.innerHTML = '<span class="spin"></span>'; const r = await api(`/providers/${b.dataset.test}/test`, { body: {} }); out.innerHTML = r.ok ? `<span style="color:var(--ok)">Works: ${esc(r.model)}, ${r.ms} ms</span>` : `<span style="color:var(--bad)">${esc(r.error)}</span>`; }
    if (b.dataset.dis) { const dis = new Set(s.disabled); dis.has(b.dataset.dis) ? dis.delete(b.dataset.dis) : dis.add(b.dataset.dis); await api('/settings', { method: 'PUT', body: { disabled: [...dis] } }); route(); refreshSide(); }
    if (b.dataset.a === 'save') { await api('/settings', { method: 'PUT', body: { budget: { daily: +$('#bd').value, monthly: +$('#bm').value, confirmAbove: +$('#bc').value, paidEnabled: $('#bp').checked, preferFree: $('#bf').checked }, teaching: { level: $('#tl').value, style: $('#ts').value }, billing: Object.fromEntries($$('[data-bill]', main).map((x) => [x.dataset.bill, x.checked ? 'paid' : 'free'])) } }); toast('Settings saved.'); refreshSide(); }
  };
};
V.usage = async () => {
  const t = S.tok; const u = await api('/usage?days=30'); if (!still(t)) return;
  const calls = u.byModel.reduce((a, m) => a + m.calls, 0), fails = u.byModel.reduce((a, m) => a + (m.calls - m.ok), 0), fb = u.byModel.reduce((a, m) => a + m.fallbacks, 0);
  main.innerHTML = ph('Usage and costs', 'Every AI call is logged with its tokens and an estimated cost. Estimates use the prices in the model registry; your provider\u2019s bill is the final word.', '<a href="#settings-ai">AI models and keys</a>') +
  `<div class="figs">${[['$' + u.spent.today.toFixed(3), `today of $${u.budget.daily}`], ['$' + u.spent.month.toFixed(2), `this month of $${u.budget.monthly}`], [calls, 'calls in 30 days'], [fails, 'failed calls'], [fb, 'answered after a fallback']].map(([v, l]) => `<div class="fig"><b>${v}</b><span>${l}</span></div>`).join('')}</div>
  <div class="grid g2"><section class="panel"><h3>By model</h3><div class="scroll"><table class="t"><thead><tr><th>Model</th><th>Calls</th><th>Tokens in / out</th><th>Cost</th></tr></thead><tbody>${u.byModel.map((m) => `<tr><td>${esc(m.provider)} · ${esc(m.model)}</td><td>${m.ok}/${m.calls}</td><td class="mono sm">${(m.in_tok || 0).toLocaleString()} / ${(m.out_tok || 0).toLocaleString()}</td><td class="mono">$${(m.cost || 0).toFixed(4)}</td></tr>`).join('') || '<tr><td class="mut">No AI calls yet.</td></tr>'}</tbody></table></div></section>
  <section class="panel"><h3>Calls per day</h3>${u.byDay.length ? L.barsEl(u.byDay.map((d) => d.d.slice(5)), u.byDay.map((d) => d.calls), (v) => String(v)).outerHTML : '<p class="mut">No data yet.</p>'}</section></div>
  <section class="panel" style="margin-top:18px"><h3>Recent calls</h3><div class="scroll"><table class="t"><thead><tr><th>When</th><th>Task</th><th>Model</th><th>Result</th><th>Time</th><th>Cost</th></tr></thead><tbody>${u.recent.map((r) => `<tr><td class="sm">${new Date(r.created).toLocaleString()}</td><td>${esc(r.task)}</td><td class="sm">${esc(r.provider)} · ${esc(r.model)}</td><td>${r.ok ? `<span class="pill ok">ok${r.fallback ? ' after fallback' : ''}</span>` : `<span class="pill bad" title="${esc(r.error || '')}">failed</span> <span class="xs mut">${esc((r.error || '').slice(0, 80))}</span>`}</td><td class="mono sm">${(r.ms / 1000).toFixed(1)} s</td><td class="mono sm">$${(r.cost || 0).toFixed(4)}</td></tr>`).join('')}</tbody></table></div></section>`;
};
V.data = async () => {
  main.innerHTML = ph('Data and account', 'Everything belongs to you: the database file, the original documents and this code.') + `<div class="grid g2"><section class="panel"><h3>Export</h3><p class="mut sm">Download all your courses, lessons, progress, notes, flashcards, conversations and extracted text as one JSON file. Original files stay in the server\u2019s data folder.</p><a class="btn" href="/api/export" download>Download export</a></section><section class="panel"><h3>Sign out</h3><p class="mut sm">Signed in as ${esc(S.user.email)}.</p><button class="btn gh" data-a="out">Sign out</button></section><section class="panel"><h3>Delete account</h3><p class="mut sm">Deletes your account, all documents with their files and indexes, courses, notes and history from this server. This cannot be undone.</p><input type="password" id="dp" placeholder="Your password" autocomplete="current-password"><button class="btn danger" data-a="del" style="margin-top:10px">Delete everything</button></section></div>`;
  main.onclick = async (e) => { const a = e.target.closest('button')?.dataset.a; if (a === 'out') { await api('/auth/logout', { body: {} }); location.reload(); } if (a === 'del' && await ask('Delete your account and all your data? This cannot be undone.', 'Delete everything', true)) { try { await api('/account', { method: 'DELETE', body: { password: $('#dp').value } }); location.reload(); } catch (err) { toast(err.message); } } };
};

// ---------- start ----------
let lastAct = Date.now();
['pointerdown', 'keydown', 'scroll'].forEach((e) => addEventListener(e, () => lastAct = Date.now(), { passive: true, capture: true }));
setInterval(() => { if (S.user && document.visibilityState === 'visible' && Date.now() - lastAct < 180000) api('/activity', { body: { sec: 60 } }).catch(() => {}); }, 60000);
async function start() {
  const me = await api('/me', { public: true }).catch(() => ({ user: null }));
  if (!me.user) { L.showAuth(); return; }
  S.user = me.user; $('#app').hidden = false; $('#top').hidden = false;
  renderNav(); refreshSide(); route();
}
$('#menu').onclick = () => $('#menu').setAttribute('aria-expanded', $('#side').classList.toggle('open'));
L.refreshSide = refreshSide; L.ph = ph; L.empty = empty; L.dropZone = dropZone; L.allL = allL; L.opts = opts; L.still = still;
document.addEventListener('DOMContentLoaded', start);
})();

// Installable app. Browsers allow this only on this computer or over https.
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
