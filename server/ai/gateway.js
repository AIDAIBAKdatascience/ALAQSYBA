// The AI gateway: chooses a model for each task, respects capabilities, budget and quotas,
// falls back to the next provider on failure, and records every call in the usage table.
const { db, now, J } = require('../db');
const { decrypt } = require('../env');
const { REG, model, priceOf, providerBase } = require('./registry');
const A = require('./adapters');

if (process.env.LUMEN_TEST === '1') {
  REG.providers.mock = { name: 'Test provider', type: 'mock', env: null, keyless: true, billing: 'local' };
  REG.models.push({ key: 'mock:quota', provider: 'mock', model: 'quota', label: 'Mock (always out of quota)', caps: ['text', 'json', 'image', 'pdf', 'audio', 'video', 'youtube', 'transcribe'], price: { in: 1, out: 1 } });
  REG.models.push({ key: 'mock:ok', provider: 'mock', model: 'ok', label: 'Mock (answers)', caps: ['text', 'json', 'image', 'pdf', 'audio', 'video', 'youtube', 'transcribe'], price: { in: 0, out: 0 }, local: true });
  for (const r of Object.values(REG.roles)) r.models = ['mock:quota', 'mock:ok'];
}

const TASK_ROLE = { outline: 'reasoning', lesson: 'reasoning', tutor: 'reasoning', questions: 'reasoning', grade: 'fast', explain: 'reasoning', verify: 'reasoning', plan: 'fast', reorganize: 'reasoning', visual: 'reasoning', flashcards: 'fast', digest: 'multimodal', ocr: 'multimodal', video: 'multimodal', transcribe: 'transcribe', storyboard: 'reasoning', quick: 'fast' };

// Mechanical tasks get a low reasoning effort: cheaper, faster, and less likely to run out of room.
const LOW_EFFORT = new Set(['ocr', 'transcribe', 'digest', 'flashcards', 'quick', 'plan']);

// What a course is built on: worth a minute of waiting for the better model.
const CAREFUL = new Set(['outline', 'lesson']);

const DEFAULT_SETTINGS = { roles: {}, disabled: [], budget: { daily: 1, monthly: 10, paidEnabled: false, preferFree: true, confirmAbove: 0.1 }, billing: { gemini: 'free', groq: 'free', openrouter: 'paid' }, teaching: { level: 'zero', style: 'intuitive', language: 'auto' } };
function settings(uid) {
  const s = J(db.prepare('SELECT data FROM settings WHERE user_id=?').get(uid)?.data, {});
  return { ...DEFAULT_SETTINGS, ...s, budget: { ...DEFAULT_SETTINGS.budget, ...(s.budget || {}) }, billing: { ...DEFAULT_SETTINGS.billing, ...(s.billing || {}) }, teaching: { ...DEFAULT_SETTINGS.teaching, ...(s.teaching || {}) } };
}
function keyFor(uid, provider) {
  const p = REG.providers[provider];
  if (!p) return null;
  const row = db.prepare('SELECT enc FROM keys WHERE user_id=? AND provider=?').get(uid, provider);
  if (row) { try { return decrypt(row.enc); } catch { /* secret changed */ } }
  if (p.env && process.env[p.env]) return process.env[p.env];
  return p.keyless ? '' : null;
}
// paid = this call can cost money
function isPaid(m, s) {
  if (m.free || m.local || REG.providers[m.provider].billing === 'local') return false;
  if (m.paidOnly) return true;
  if (m.freeTier && (s.billing[m.provider] || 'free') === 'free') return false;
  const p = priceOf(m); return p.in + p.out + p.perHour > 0;
}
// Cooldowns are kept in the database too, so a restart does not send new requests to a provider
// that already said its quota is used up.
const cooldown = new (class extends Map { // key -> { until, reason }
  set(k, v) { db.prepare('INSERT INTO cooldowns(k,until,reason) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET until=excluded.until, reason=excluded.reason').run(k, v.until, v.reason); return super.set(k, v); }
  delete(k) { db.prepare('DELETE FROM cooldowns WHERE k=?').run(k); return super.delete(k); }
})();
db.prepare('DELETE FROM cooldowns WHERE until<=?').run(now());
for (const r of db.prepare('SELECT * FROM cooldowns').all()) cooldown.set(r.k, { until: r.until, reason: r.reason });
// These providers count limits per model, the others per account.
const coolKey = (m) => m.provider + (['gemini', 'groq', 'openrouter', 'mock'].includes(m.provider) ? ':' + m.model : '');
const resting = (m) => [m.provider, coolKey(m)].map((k) => cooldown.get(k)).find((c) => c && c.until > now());
// Gemini resets daily quotas at midnight Pacific time; for the others wait for the next local day.
function quotaReset(m) {
  if (m.provider !== 'gemini') { const t = new Date(); t.setHours(24, 5, 0, 0); return +t; }
  const [h, mi] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number);
  return now() + ((24 - h) * 60 - mi + 5) * 60e3;
}
function coolDown(m, e) {
  if (e.kind === 'quota') cooldown.set(coolKey(m), { until: quotaReset(m), reason: 'quota used up' });
  else if (e.kind === 'auth') cooldown.set(m.provider, { until: now() + 3600e3, reason: 'key rejected' });
  else if (e.kind === 'rate') cooldown.set(coolKey(m), { until: now() + Math.min(3600e3, Math.max(1000, e.retryAfter || 60e3)), reason: 'rate limited' });
}
const day = () => new Date().toISOString().slice(0, 10);
function spent(uid) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const m0 = new Date(d0.getFullYear(), d0.getMonth(), 1);
  const q = db.prepare('SELECT COALESCE(SUM(cost),0) c FROM usage WHERE user_id=? AND created>=?');
  return { today: q.get(uid, +d0).c, month: q.get(uid, +m0).c };
}
// Rough size in tokens. Formulas and non-Latin text take more tokens per character than English prose.
const CHARS_PER_TOKEN = 3.2;
const textTokens = (t) => { const s = String(t || ''); const odd = (s.match(/[^\x00-\x7f]/g) || []).length; return (s.length - odd) / CHARS_PER_TOKEN + odd / 1.6; };
const estTokens = (req) => Math.ceil(textTokens(req.system) + req.messages.reduce((a, m) => a + textTokens(m.text), 0)) + req.messages.flatMap((m) => m.parts || []).reduce((a, p) => a + (p.estTok || 2048), 0);

// Free plans count prompt + answer per minute, so that number is also the largest possible request.
const capOf = (m, s) => Math.min(m.freeTpm && !isPaid(m, s) ? m.freeTpm : Infinity, m.window || Infinity);
// The free tokens per minute refill steadily. Counting them here avoids sending requests that would be refused.
const MINUTE = +(process.env.LUMEN_MINUTE_MS || 60e3); // shorter in tests
const buckets = new Map(); // coolKey -> { left, t }
function bucket(m) { const b = buckets.get(coolKey(m)) || { left: m.freeTpm, t: now() }; const t = now(); b.left = Math.min(m.freeTpm, b.left + (t - b.t) / MINUTE * m.freeTpm); b.t = t; buckets.set(coolKey(m), b); return b; }
const refill = (m, need, s) => { if (!m.freeTpm || isPaid(m, s)) return 0; const b = bucket(m); return b.left >= need ? 0 : Math.ceil((need - b.left) / m.freeTpm * MINUTE); };

// Real tokens / estimated tokens, learned from answers and refusals: formulas take more tokens than plain text.
const density = new Map();
const dense = (m) => density.get(m.key) || 1.1;
const learn = (m, real, est) => { if (real > 0 && est > 300) density.set(m.key, Math.min(2, Math.max(1, real / est * 1.03, dense(m) * 0.97))); };

// Ollama needs no key, so the only honest status is asking it.
const ollama = { up: false, models: [], t: 0 };
async function probeOllama(force) {
  if (!force && now() - ollama.t < 20e3) return ollama;
  ollama.t = now();
  try { const r = await fetch(providerBase('ollama').replace(/\/v1\/?$/, '') + '/api/tags', { signal: AbortSignal.timeout(1500) }); const j = await r.json(); ollama.models = (j.models || []).map((m) => m.name); ollama.up = Array.isArray(j.models); } catch { ollama.up = false; ollama.models = []; }
  return ollama;
}
const slow = new Map(); // coolKey -> until: a model that just timed out is tried after the others

function candidates(uid, role, needs, s) {
  const order = (s.roles[role] && s.roles[role].length ? s.roles[role] : REG.roles[role]?.models) || [];
  const sp = spent(uid);
  const overBudget = sp.today >= s.budget.daily || sp.month >= s.budget.monthly;
  // Other free models that can do the task come after the chosen order, so one missing entry never means "no AI".
  const spare = process.env.LUMEN_TEST === '1' ? [] : REG.models.filter((m) => !order.includes(m.key) && !isPaid(m, s)).map((m) => m.key);
  let all = [...order, ...spare].map(model).filter(Boolean).filter((m) => {
    if (m.provider === 'ollama' && !(ollama.up && ollama.models.some((x) => x === m.model || x.split(':')[0] === m.model))) return false;
    if (s.disabled.includes(m.provider)) return false;
    if (needs.some((c) => !m.caps.includes(c))) return false;
    if (keyFor(uid, m.provider) === null) return false;
    if (isPaid(m, s) && (!s.budget.paidEnabled || overBudget)) return false;
    return true;
  });
  const late = (m) => (slow.get(coolKey(m)) || 0) > now();
  all = [...all.filter((m) => !late(m)), ...all.filter(late)];
  if (s.budget.preferFree) all = [...all.filter((m) => !isPaid(m, s)), ...all.filter((m) => isPaid(m, s))];
  return { all, list: all.filter((m) => !resting(m)), overBudget, spent: sp };
}
const costOf = (m, r, s) => { if (!isPaid(m, s)) return 0; const p = priceOf(m, r.inTok); return ((r.inTok || 0) * p.in + (r.outTok || 0) * p.out) / 1e6 + (r.seconds ? Math.max(10, r.seconds) / 3600 * p.perHour : 0); };

function log(uid, task, m, r, ok, err, fallback, ms, s) {
  const cost = costOf(m, r, s); // failed calls that produced tokens are billed too
  db.prepare('INSERT INTO usage(user_id,task,provider,model,in_tok,out_tok,cost,ok,error,fallback,ms,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(uid, task, m.provider, m.model, r.inTok || 0, r.outTok || 0, cost, ok ? 1 : 0, err ? String(err).slice(0, 300) : null, fallback ? 1 : 0, ms, now());
  return cost;
}

async function callModel(m, key, req) {
  if (m.provider === 'mock') {
    if (m.model === 'quota') throw new A.AIError('429: You exceeded your current quota', 'quota', 429);
    const f = global.__lumenMock || (() => 'ok');
    return { text: await f(req), inTok: 10, outTok: 10 };
  }
  return A.call(m, key, req);
}

const confirmError = (est, m, extra = '') => Object.assign(new Error(`This may cost up to about $${est < 0.01 ? est.toFixed(3) : est.toFixed(2)} on ${m.label}${extra}.`), { code: 'confirm', status: 402, estimate: est });
const MAX_WAIT = 15 * 60e3, SHORT_WAIT = 45e3; // background job, person waiting at the screen
const CAN = { pdf: 'read scanned PDF pages', image: 'read images', audio: 'listen to audio', video: 'watch video', youtube: 'watch YouTube' };
/**
 * run({ uid, task, system, messages | prompt, parts, json, maxOut, needs, confirmed, timeout, wait, onWait })
 * wait: background jobs set it to sit out a per-minute limit instead of failing or moving to a paid model.
 * build({ chars, tight }): makes the prompt for the model that will answer. chars = room for source text
 *   (Infinity without a small limit), tight = the model has a small limit, so ask for a compact answer.
 *   It returns { prompt | messages, system, ...anything }, and run() returns that object as `built`.
 * minOut: the smallest answer length in tokens that still makes sense for the task.
 * returns { text, provider, model, label, cost, fallbacks:[...], truncated }
 */
async function run(o) {
  const s = settings(o.uid);
  const role = TASK_ROLE[o.task] || 'reasoning';
  if (process.env.LUMEN_TEST !== '1') await probeOllama();
  const parts = o.parts || [];
  const needs = ['text', ...(o.needs || [])];
  for (const p of parts) {
    if (p.uri && /youtu/.test(p.uri)) needs.push('youtube');
    else if (p.mime === 'application/pdf') needs.push('pdf');
    else if (p.mime?.startsWith('image/')) needs.push('image');
    else if (p.mime?.startsWith('video/')) needs.push('video');
    else if (p.mime?.startsWith('audio/')) needs.push('audio');
  }
  const base = { json: !!o.json, maxOut: o.maxOut || 4000, timeout: o.timeout || 120000, effort: LOW_EFFORT.has(o.task) ? 'low' : undefined };
  const suffix = o.suffix || '';
  const fill = (b) => ({ ...base, system: b.system ?? o.system, messages: b.messages || [{ role: 'user', text: b.prompt + suffix, parts }], built: b });
  const made = new Map();
  // The request as this model will get it: { req, inTok, room (tokens left for the answer), fits, need }.
  const plan = (m) => {
    if (made.has(m.key)) return made.get(m.key);
    const cap = capOf(m, s); let r;
    if (cap === Infinity) { const req = fill(o.build ? o.build({ chars: Infinity, tight: false }) : o); r = { req, inTok: estTokens(req), room: Infinity, fits: true, need: 0 }; }
    else {
      const effort = base.effort || o.effort || (m.freeTpm ? 'medium' : undefined);
      const most = m.freeOut && !isPaid(m, s) ? m.freeOut : Infinity;
      const min = Math.min(o.minOut || 3000, base.maxOut) + A.thinkRoom(m, effort);
      let req, inTok; const est = (r) => Math.ceil(estTokens(r) * dense(m));
      if (!o.build) { req = fill(o); inTok = est(req); }
      else {
        const spare = cap - 200 - min - est(fill(o.build({ chars: 0, tight: true })));
        let chars = Math.max(0, Math.floor(spare * CHARS_PER_TOKEN / dense(m)));
        for (let i = 0; i < 8; i++) { req = fill(o.build({ chars, tight: true })); inTok = est(req); if (inTok + min + 200 <= cap) break; chars = Math.floor(chars * 0.75); }
      }
      req.effort = effort; const room = Math.min(cap - 200 - inTok, most);
      // One request may not exceed prompt + reserved answer (room). The minute limit is often charged less than
      // that, so pacing counts on a part of the answer and a refusal is simply waited out.
      r = { req, inTok, room, fits: room >= min, need: Math.min(cap, inTok + Math.ceil(min * 0.6)) };
    }
    made.set(m.key, r); return r;
  };
  const maxWait = o.wait ? MAX_WAIT : SHORT_WAIT;
  // Resting = told to pause, or its free tokens for this minute are spent.
  const rest = (m) => { const c = resting(m); if (c) return c; const ms = refill(m, plan(m).need, s); return ms ? { until: now() + ms, reason: 'rate limited' } : undefined; };
  const fallbacks = [], tried = new Set(), resized = new Map(); let waited = 0, longer = false, loose = false;
  for (;;) {
    const c = candidates(o.uid, role, [...new Set(needs)], s);
    const usable = c.all.filter((m) => (!o.only || o.only.includes(m.key)) && !tried.has(m.key));
    const fitting = usable.filter((x) => plan(x).fits);
    const m = fitting.find((x) => !rest(x));
    const hold = o.wait && m && (isPaid(m, s) || (m.weak && CAREFUL.has(o.task)));
    if (!m || hold) {
      const soon = fitting.map((x) => [x, rest(x)]).filter(([x, r]) => r?.reason === 'rate limited' && (!m || (!isPaid(x, s) && !(isPaid(m, s) ? false : x.weak) && usable.indexOf(x) < usable.indexOf(m))));
      const ms = Math.max(300, Math.min(...soon.map(([, r]) => r.until)) - now() + 100);
      if (soon.length && waited + ms <= maxWait) { o.onWait?.(ms); await new Promise((r) => setTimeout(r, ms)); waited += ms; continue; }
    }
    if (!m) {
      if (fallbacks.some((f) => !['rate', 'quota'].includes(f.reason))) throw Object.assign(new Error('All AI providers failed for this task. ' + fallbacks.map((f) => `${f.model}: ${f.reason}`).join('; ')), { code: 'all_failed', status: 502, fallbacks });
      const lacks = needs.filter((n) => CAN[n]); const have = [...new Set(REG.models.filter((x) => !s.disabled.includes(x.provider) && !REG.providers[x.provider].keyless && keyFor(o.uid, x.provider) !== null).map((x) => REG.providers[x.provider].name))];
      const busy = c.all.filter((x) => (!o.only || o.only.includes(x.key)) && plan(x).fits).map(rest).filter(Boolean).sort((a, b) => a.until - b.until)[0];
      const msg = busy ? `${busy.reason === 'quota used up' ? 'The free daily limit of every available AI model is used up' : `Every AI model for this task is resting (${busy.reason})`}. The first one is available again ${busy.until - now() < 12 * 3600e3 && new Date(busy.until).getDate() === new Date().getDate() ? 'at' : 'tomorrow at'} ${new Date(busy.until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Work done so far is kept.`
        : usable.length ? 'This request is too large for the free limits of the available models. Choose less material at once, or add a free Gemini key in AI settings.'
        : c.overBudget ? 'Your AI budget for today or this month is used up, and no free or local model is available for this task. Raise the budget or add a free provider in AI settings.'
        : lacks.length && have.length ? `None of your active AI providers (${have.join(', ')}) can ${lacks.map((n) => CAN[n]).join(' or ')}. A free Gemini key can: add or enable it in AI settings.`
        : 'No AI model is available for this task. Add a free Groq or Gemini key in AI settings, or start Ollama.';
      throw Object.assign(new Error(msg), { code: 'no_provider', status: 503, tooLarge: usable.length > 0 && !fitting.length });
    }
    const { req, inTok, room, need } = plan(m);
    // Ask before an expensive call, also when a free model failed and a paid one is next.
    if (!o.confirmed && s.budget.confirmAbove > 0) {
      const est = costOf(m, { inTok, outTok: req.maxOut }, s);
      if (est > s.budget.confirmAbove) throw confirmError(est, m, fallbacks.length ? ' (the models before it did not answer)' : '');
    }
    const key = keyFor(o.uid, m.provider);
    const call = { ...req, maxOut: longer ? req.maxOut * 2 : req.maxOut, hardMax: room, ...(loose ? { json: false } : {}) };
    for (let attempt = 0; attempt < 2; attempt++) {
      const t0 = now(); const metered = m.freeTpm && !isPaid(m, s); if (metered) bucket(m).left -= need;
      const settle = (u) => { if (metered) bucket(m).left += need - (u.inTok || 0) - (u.outTok || 0); };
      try {
        const r = await callModel(m, key, call);
        if (r.truncated && req.json) throw new A.AIError('The answer was cut off at the length limit.', 'truncated', undefined, { usage: r });
        if (!r.text || !r.text.trim()) throw new A.AIError('Empty answer.', r.truncated ? 'truncated' : 'server', undefined, { usage: r });
        settle(r); slow.delete(coolKey(m)); if (metered && !parts.length) learn(m, r.inTok, estTokens(req));
        const cost = log(o.uid, o.task, m, r, true, null, fallbacks.length > 0, now() - t0, s);
        return { text: r.text, provider: m.provider, model: m.model, label: m.label, cost, fallbacks, truncated: !!r.truncated, built: req.built };
      } catch (e) {
        settle(e.usage || {});
        // "Limit 8000, Requested 8114" tells the real size: make the request again, smaller, for the same model.
        const size = e.kind === 'too_large' && metered && !parts.length && e.message.match(/Limit (\d+), Requested (\d+)/);
        const again = size && (resized.get(m.key) || 0) < 2;
        if (again) { resized.set(m.key, (resized.get(m.key) || 0) + 1); density.set(m.key, Math.min(2, Math.max(dense(m) * 1.05, (+size[2] - A.outLimit(m, call)) / estTokens(req) * 1.03))); made.delete(m.key); }
        if (e.kind === 'timeout') slow.set(coolKey(m), now() + 30 * 60e3);
        log(o.uid, o.task, m, e.usage || {}, false, e.message, fallbacks.length > 0, now() - t0, s);
        if (again) break;
        coolDown(m, e);
        // Groq refuses JSON it finds invalid, usually because of LaTeX. runJSON can read that, so ask without the strict mode.
        if (/json_validate_failed/.test(e.message)) { loose = true; call.json = false; }
        if ((e.kind === 'server' || e.kind === 'network') && attempt === 0) { await new Promise((r) => setTimeout(r, 1500)); continue; }
        fallbacks.push({ model: m.label, reason: e.kind || 'error', message: e.message.slice(0, 200) });
        if (e.kind === 'truncated' && !longer && room === Infinity) { longer = true; break; } // once more with twice the room
        if (e.kind !== 'rate') tried.add(m.key); // a rate limit is waited out above
        break;
      }
    }
  }
}
// Ask once for a job made of many calls, so thirty cheap calls cannot add up unnoticed.
function confirmBulk({ uid, task, needs = [], inTok, outTok, confirmed }) {
  const s = settings(uid); const m = candidates(uid, TASK_ROLE[task], ['text', ...needs], s).list[0];
  if (!m || confirmed || !(s.budget.confirmAbove > 0)) return;
  const est = costOf(m, { inTok, outTok }, s);
  if (est > s.budget.confirmAbove) throw confirmError(est, m, ' in total');
}
// Whisper-style speech to text. Returns null when no such model is usable right now.
async function transcribeAudio(uid, buf, mime, name) {
  const s = settings(uid);
  const m = candidates(uid, 'transcribe', ['transcribe-audio'], s).list[0]; if (!m) return null;
  const t0 = now();
  try {
    const r = await A.transcribe(m, keyFor(uid, m.provider), buf, mime, name);
    log(uid, 'transcribe', m, { seconds: r.seconds }, true, null, false, now() - t0, s);
    return { segments: r.segments, label: m.label };
  } catch (e) { log(uid, 'transcribe', m, {}, false, e.message, false, now() - t0, s); coolDown(m, e); throw e; }
}

// Tolerant JSON parsing: models often write LaTeX with single backslashes inside JSON strings.
// "\n" is a line break unless it starts a LaTeX command such as \nu or \neq.
const TEX_N = /^n(?:u|e|eq|eqq|eg|ot|otin|i|abla|mid|leq|geq|less|gtr|exists|earrow|warrow|atural|parallel|olimits|onumber|ewline|sim|cong|prec|succ|subseteq|supseteq|ormalsize|rightarrow|leftarrow)(?![a-z])/;
function fixJ(s) { let o = '', ins = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (!ins) { if (c === '"') ins = true; o += c; continue; } if (c === '"') { ins = false; o += c; continue; } if (c === '\\') { const n = s[i + 1]; if (n === '\\' || n === '"' || n === '/') { o += c + n; i++; continue; } if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(s.substr(i + 2, 4))) { o += c; continue; } if (n === 'n' && !TEX_N.test(s.slice(i + 1, i + 16))) { o += '\\n'; i++; continue; } o += '\\\\'; continue; } if (c === '\n') { o += '\\n'; continue; } if (c === '\r' || c === '\t') { o += ' '; continue; } o += c; } return o; }
function parseJSON(t) { t = String(t).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''); const a = t.search(/[[{]/); if (a < 0) throw new Error('no json'); const close = t[a] === '{' ? '}' : ']'; return JSON.parse(fixJ(t.slice(a, t.lastIndexOf(close) + 1))); }
const JR = '\n\nOUTPUT FORMAT: reply with one JSON value only: no words before or after it and no code fences. Inside JSON strings write every LaTeX backslash doubled (\\\\frac, \\\\int). Do not write line breaks inside strings; use separate array items. In text, write math as $...$ inline or $$...$$ display.';
async function runJSON(o) {
  const r = await run({ ...o, suffix: JR, json: true });
  try { return { ...r, data: parseJSON(r.text) }; } catch { /* repair once */ }
  const r2 = await run({ uid: o.uid, task: 'quick', wait: o.wait, confirmed: o.confirmed, prompt: 'The text below was meant to be one valid JSON value but does not parse. Return only the corrected JSON with the same content.' + JR + '\n\n' + r.text.slice(0, 60000), json: true, maxOut: o.maxOut });
  try { return { ...r, data: parseJSON(r2.text) }; } catch { const e = new Error('The AI answer could not be read. Try again.'); e.status = 502; throw e; }
}

// Does the first model for this task work under a small free limit? Then callers split the work.
async function isTight(uid, task) {
  if (process.env.LUMEN_TEST !== '1') await probeOllama();
  const s = settings(uid); const m = candidates(uid, TASK_ROLE[task] || 'reasoning', ['text'], s).all.find((x) => resting(x)?.reason !== 'quota used up');
  return !!m && capOf(m, s) < Infinity;
}
async function status(uid) {
  const s = settings(uid); const o = await probeOllama(true); const want = REG.models.find((m) => m.provider === 'ollama')?.model;
  return Object.entries(REG.providers).map(([id, p]) => {
    const userKey = db.prepare('SELECT hint FROM keys WHERE user_id=? AND provider=?').get(uid, id);
    const cd = [...cooldown.entries()].filter(([k, v]) => k.split(':')[0] === id && v.until > now()).map(([k, v]) => ({ scope: k, until: v.until, reason: v.reason }));
    return { id, name: p.name, billing: p.billing, billingMode: s.billing[id] || null, note: p.note || '', site: p.site, keyless: !!p.keyless, source: userKey ? 'yours' : p.env && process.env[p.env] ? 'server' : p.keyless ? 'none needed' : 'missing', hint: userKey?.hint || null, disabled: s.disabled.includes(id), cooldowns: cd, env: p.env, ...(id === 'ollama' ? { state: !o.up ? 'not running' : o.models.some((x) => x === want || x.split(':')[0] === want) ? 'running' : 'model missing', want } : {}) };
  });
}
async function test(uid, provider) {
  const m = REG.models.find((x) => x.provider === provider && x.caps.includes('text'));
  if (!m) throw new Error('No text model registered for this provider.');
  const key = keyFor(uid, provider);
  if (key === null) throw new Error('No key saved for this provider.');
  if (provider === 'ollama') {
    const o = await probeOllama(true);
    if (!o.up) throw new A.AIError('Ollama is not running on this computer. It is optional: install it from ollama.com and start it.', 'network');
    if (!o.models.some((x) => x === m.model || x.split(':')[0] === m.model)) throw new A.AIError(`Ollama is running, but the model ${m.model} is not downloaded yet. Run: ollama pull ${m.model}`, 'bad_request');
  }
  const s = settings(uid); const t0 = now();
  try {
    // Room for hidden reasoning: with a tiny limit a reasoning model returns nothing and still "succeeds".
    const r = await callModel(m, key, { messages: [{ role: 'user', text: 'Reply with the single word: ready' }], maxOut: 200, effort: 'low', timeout: 60000 });
    if (!r.text?.trim()) throw new A.AIError('The provider answered, but with no text.', 'server', undefined, { usage: r });
    log(uid, 'test', m, r, true, null, false, now() - t0, s);
    for (const k of [m.provider, coolKey(m)]) if (cooldown.has(k)) cooldown.delete(k);
    return { ok: true, model: m.label, ms: now() - t0, reply: r.text.trim().slice(0, 40) };
  } catch (e) { log(uid, 'test', m, e.usage || {}, false, e.message, false, now() - t0, s); throw e; }
}
module.exports = { density, isTight, buckets, probeOllama, candidates, confirmBulk, transcribeAudio, cooldown, coolDown, run, runJSON, parseJSON, settings, keyFor, status, test, REG, isPaid, spent, DEFAULT_SETTINGS, day };
