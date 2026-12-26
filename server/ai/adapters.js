// Provider adapters: plain fetch calls to each official API. No SDKs, no subscription access.
// Every adapter takes the same request shape and returns { text, inTok, outTok, truncated }.
// req: { system, messages:[{role:'user'|'assistant', text, parts:[{mime, data(base64)} | {mime, uri}]}], json, maxOut, effort, timeout }
// Calls are streamed even when the caller wants the whole answer: Node's fetch gives up when no response
// headers arrive for 5 minutes, which a long lesson or transcript would hit.
const { REG, providerBase } = require('./registry');

class AIError extends Error {
  constructor(message, kind, status, extra) { super(message); this.kind = kind; this.status = status; Object.assign(this, extra); }
}
// kind: auth | quota | rate | too_large | timeout | server | bad_request | blocked | truncated | network
// quota = nothing more today (or no credit); rate = wait a moment. Both arrive as 429, often with the same
// "check your plan and billing" sentence, so the limit that was hit decides, not the word "quota".
function classify(status, body) {
  const b = String(body || '');
  if (/API_KEY_INVALID|API key not valid|invalid x-api-key|invalid_api_key/i.test(b) || status === 401) return 'auth';
  if (status === 403) return /key|credential|billing|suspended|denied access|project/i.test(b) ? 'auth' : 'bad_request';
  if (/credit balance is too low|insufficient_quota/i.test(b) || status === 402) return 'quota';
  if (status === 413) return 'too_large';
  if (status === 429) {
    if (/per ?day|\bRPD\b|\bTPD\b|\bASD\b|daily|quota_exceeded/i.test(b)) return 'quota';
    if (/per ?(second|minute|hour)|\bRPM\b|\bTPM\b|\bASH\b|rate_limit/i.test(b)) return 'rate';
    return /quota|exhaust|insufficient/i.test(b) ? 'quota' : 'rate';
  }
  if (/json_validate_failed/.test(b)) return 'server'; // the model wrote broken JSON: worth one more try
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 500) return 'server';
  return 'bad_request';
}
// How long the provider asks us to wait, in ms (header, Gemini RetryInfo, or Groq's "try again in 7m12.5s").
function retryAfter(headers, body) {
  const h = parseFloat(headers?.get?.('retry-after')); if (h > 0) return h * 1000;
  const g = String(body).match(/"retryDelay":\s*"([\d.]+)s"/); if (g) return +g[1] * 1000;
  const t = String(body).match(/try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?/i);
  const ms = t ? ((+t[1] || 0) * 3600 + (+t[2] || 0) * 60 + (+t[3] || 0)) * 1000 : 0;
  return ms || undefined;
}
const httpError = (r, txt) => new AIError(`${r.status}: ${txt.replace(/ in organization `[^`]*`/g, '').slice(0, 400)}`, classify(r.status, txt), r.status, { retryAfter: retryAfter(r.headers, txt) });
const netError = (e) => e instanceof AIError ? e
  : e.name === 'AbortError' || /TIMEOUT/.test(e.cause?.code || '') ? new AIError('The provider did not answer in time.', 'timeout')
  : new AIError('Could not reach the provider: ' + (e.cause?.message || e.message), 'network');

async function post(url, headers, body, timeout) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout || 90000);
  try {
    const r = await fetch(url, { method: 'POST', headers, body: body instanceof FormData ? body : JSON.stringify(body), signal: ctl.signal });
    const txt = await r.text();
    if (!r.ok) throw httpError(r, txt);
    try { return JSON.parse(txt); } catch { throw new AIError('The provider returned something that is not JSON.', 'server'); }
  } catch (e) { throw netError(e); } finally { clearTimeout(t); }
}
// POST and read a server-sent event stream; onData gets each parsed "data:" value.
async function postStream(url, headers, body, timeout, onData) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout || 90000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) throw httpError(r, await r.text());
    const dec = new TextDecoder(); let buf = '';
    const line = (l) => {
      if (!l.startsWith('data:')) return;
      const d = l.slice(5).trim(); if (!d || d === '[DONE]') return;
      let j; try { j = JSON.parse(d); } catch { throw new AIError('The provider sent an unreadable stream.', 'server'); }
      if (j.error) { const m = JSON.stringify(j.error); const st = +j.error.code || (/overloaded|api_error|server_error/.test(m) ? 503 : /rate_limit/.test(m) ? 429 : 400); throw new AIError(`${st}: ${m.slice(0, 400)}`, classify(st, m), st, { retryAfter: retryAfter(null, m) }); }
      onData(j);
    };
    for await (const chunk of r.body) { buf += dec.decode(chunk, { stream: true }); const ls = buf.split(/\r?\n/); buf = ls.pop(); ls.forEach(line); }
    if (buf) line(buf);
  } catch (e) { throw netError(e); } finally { clearTimeout(t); }
}
// Reasoning is hidden but counted as output, so it needs room on top of the answer.
const thinkRoom = (m, effort) => Math.ceil((m.think || 0) * (m.freeTpm && effort === 'low' ? 0.4 : 1));
const outLimit = (m, req) => Math.min((req.maxOut || 4000) + thinkRoom(m, req.effort), m.maxOut || 8000, req.hardMax || Infinity);

const anthropic = async (m, key, req) => {
  const content = (msg) => [
    ...(msg.parts || []).filter((p) => p.data).map((p) => p.mime === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: p.mime, data: p.data } }
      : { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } }),
    { type: 'text', text: msg.text || '' }
  ];
  const body = { model: m.model, max_tokens: outLimit(m, req), stream: true, system: req.system || undefined, messages: req.messages.map((x) => ({ role: x.role, content: content(x) })) };
  if (m.effort && req.effort) body.output_config = { effort: req.effort };
  let text = '', inTok = 0, outTok = 0, stop = null;
  await postStream(providerBase('anthropic') + '/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body, req.timeout, (j) => {
    if (j.type === 'message_start') inTok = j.message?.usage?.input_tokens || 0;
    else if (j.type === 'content_block_delta' && j.delta?.type === 'text_delta') text += j.delta.text;
    else if (j.type === 'message_delta') { stop = j.delta?.stop_reason || stop; outTok = j.usage?.output_tokens ?? outTok; }
  });
  if (stop === 'refusal') throw new AIError('Claude declined this request.', 'blocked', undefined, { usage: { inTok, outTok } });
  return { text, inTok, outTok, truncated: stop === 'max_tokens' || stop === 'model_context_window_exceeded' };
};

const gemini = async (m, key, req) => {
  const parts = (msg) => [
    ...(msg.parts || []).map((p) => p.uri ? { fileData: { ...(p.mime ? { mimeType: p.mime } : {}), fileUri: p.uri } } : { inlineData: { mimeType: p.mime, data: p.data } }),
    { text: msg.text || '' }
  ];
  const body = {
    contents: req.messages.map((x) => ({ role: x.role === 'assistant' ? 'model' : 'user', parts: parts(x) })),
    generationConfig: { maxOutputTokens: outLimit(m, req), ...(req.json ? { responseMimeType: 'application/json' } : {}), ...(m.effort && req.effort ? { thinkingConfig: { thinkingLevel: req.effort.toUpperCase() } } : {}) }
  };
  if (req.system) body.systemInstruction = { parts: [{ text: req.system }] };
  let text = '', inTok = 0, outTok = 0, stop = null, block = null;
  await postStream(`${providerBase('gemini')}/v1beta/models/${encodeURIComponent(m.model)}:streamGenerateContent?alt=sse`, { 'x-goog-api-key': key }, body, req.timeout, (j) => {
    const c = j.candidates?.[0];
    text += (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    stop = c?.finishReason || stop; block = j.promptFeedback?.blockReason || block;
    if (j.usageMetadata) { inTok = j.usageMetadata.promptTokenCount || inTok; outTok = (j.usageMetadata.candidatesTokenCount || 0) + (j.usageMetadata.thoughtsTokenCount || 0); }
  });
  // RECITATION is common when transcribing published books: the answer stops, so another model has to do it.
  if (block || (stop && !['STOP', 'MAX_TOKENS'].includes(stop))) throw new AIError('Gemini stopped the answer (' + (block || stop) + ').', 'blocked', undefined, { usage: { inTok, outTok } });
  return { text, inTok, outTok, truncated: stop === 'MAX_TOKENS' };
};

// Upload a large file to the Gemini Files API (needed for video, audio and big PDFs). Returns { uri, mime }.
async function geminiUpload(key, buf, mime, name) {
  const base = providerBase('gemini');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 900000);
  const ok = async (r) => { const txt = await r.text(); if (!r.ok) { const e = httpError(r, txt); e.message = 'Gemini upload failed: ' + e.message; throw e; } return txt ? JSON.parse(txt) : {}; };
  try {
    const start = await fetch(`${base}/upload/v1beta/files`, { method: 'POST', signal: ctl.signal, headers: { 'x-goog-api-key': key, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(buf.length), 'X-Goog-Upload-Header-Content-Type': mime, 'content-type': 'application/json' }, body: JSON.stringify({ file: { display_name: name.slice(0, 100) } }) });
    await ok(start);
    const url = start.headers.get('x-goog-upload-url');
    if (!url) throw new AIError('Gemini did not return an upload address.', 'server');
    let { file } = await ok(await fetch(url, { method: 'POST', signal: ctl.signal, headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' }, body: buf }));
    while (file?.state === 'PROCESSING') {
      await new Promise((r) => setTimeout(r, +process.env.LUMEN_POLL_MS || 5000));
      file = await ok(await fetch(`${base}/v1beta/${file.name}`, { signal: ctl.signal, headers: { 'x-goog-api-key': key } }));
    }
    if (file?.state !== 'ACTIVE') throw new AIError('Gemini could not process the file (state ' + file?.state + ').', 'bad_request');
    return { uri: file.uri, mime: file.mimeType || mime };
  } catch (e) { throw netError(e); } finally { clearTimeout(t); }
}

const openai = async (m, key, req) => {
  const content = (msg) => {
    const imgs = (msg.parts || []).filter((p) => p.data && p.mime.startsWith('image/'));
    if (!imgs.length) return msg.text || '';
    return [{ type: 'text', text: msg.text || '' }, ...imgs.map((p) => ({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } }))];
  };
  const body = { model: m.model, stream: true, stream_options: { include_usage: true }, messages: [...(req.system ? [{ role: 'system', content: req.system }] : []), ...req.messages.map((x) => ({ role: x.role, content: content(x) }))] };
  if (m.provider !== 'ollama') body[m.tokenParam || 'max_tokens'] = outLimit(m, req);
  if (req.json && m.provider !== 'ollama') body.response_format = { type: 'json_object' };
  if (m.effort && req.effort) body.reasoning_effort = req.effort;
  Object.assign(body, m.extra);
  const headers = key ? { authorization: 'Bearer ' + key } : {};
  if (m.provider === 'openrouter') { headers['HTTP-Referer'] = 'http://localhost'; headers['X-Title'] = 'Lumen'; }
  let text = '', inTok = 0, outTok = 0, stop = null;
  await postStream(providerBase(m.provider) + '/chat/completions', headers, body, req.timeout, (j) => {
    const c = j.choices?.[0]; text += c?.delta?.content || ''; stop = c?.finish_reason || stop;
    const u = j.usage || j.x_groq?.usage; if (u) { inTok = u.prompt_tokens || 0; outTok = u.completion_tokens || 0; }
  });
  if (stop === 'content_filter') throw new AIError('The provider blocked this answer.', 'blocked', undefined, { usage: { inTok, outTok } });
  return { text, inTok, outTok, truncated: stop === 'length' };
};

// Speech to text through any OpenAI-compatible /audio/transcriptions endpoint (Groq Whisper, OpenAI).
async function transcribe(m, key, buf, mime, name) {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime }), name);
  fd.append('model', m.model);
  fd.append('response_format', 'verbose_json');
  const j = await post(providerBase(m.provider) + '/audio/transcriptions', { authorization: 'Bearer ' + key }, fd, 280000);
  const segments = (j.segments?.length ? j.segments : [{ start: 0, text: j.text || '' }]).map((s) => ({ start: s.start, text: s.text }));
  return { segments, seconds: j.duration || segments[segments.length - 1].start };
}

const CALL = { anthropic, gemini, openai };
module.exports = { call: (m, key, req) => CALL[REG.providers[m.provider].type](m, key, req), geminiUpload, transcribe, AIError, classify, retryAfter, thinkRoom, outLimit };
