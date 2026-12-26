// Model registry. Edit data/models.json to change models without touching code.
// Prices are USD per 1M tokens, read on the official pages on the date in `checked`:
//   Anthropic  https://platform.claude.com/docs/en/models/overview
//   Gemini     https://aistudio.google.com/docs/pricing (ai.google.dev redirects there)
//   OpenAI     https://developers.openai.com/api/docs/pricing
//   Groq       https://console.groq.com/docs/models and /docs/rate-limits
// "Checked" means the ID, price and limits match those pages, not that a call was made with a key.
// Fields: price.over = price of the whole request above that many input tokens; price.next = announced change;
// think = extra output room for hidden reasoning, which every provider counts as output;
// effort = the model accepts a reasoning effort setting; freeTpm = tokens per minute on the free plan (prompt + answer); freeOut = answer tokens per minute there;
// weak = makes more mistakes, so background lessons wait for a better free model;
// window = keep prompt + answer under this many tokens; free = never costs money; extra = sent with every request.
const fs = require('fs');
const path = require('path');
const { DATA } = require('../db');

const DEFAULT = {
  checked: '2026-12-26',
  providers: {
    anthropic: { name: 'Anthropic Claude', type: 'anthropic', base: 'https://api.anthropic.com', env: 'ANTHROPIC_API_KEY', billing: 'paid', site: 'https://console.anthropic.com' },
    gemini: { name: 'Google Gemini', type: 'gemini', base: 'https://generativelanguage.googleapis.com', env: 'GEMINI_API_KEY', billing: 'free-tier', site: 'https://aistudio.google.com/apikey', note: 'Free tier: Google may use prompts to improve its products. With billing enabled the paid tier applies.' },
    openai: { name: 'OpenAI', type: 'openai', base: 'https://api.openai.com/v1', env: 'OPENAI_API_KEY', billing: 'paid', site: 'https://platform.openai.com/api-keys' },
    groq: { name: 'Groq', type: 'openai', base: 'https://api.groq.com/openai/v1', env: 'GROQ_API_KEY', billing: 'free-tier', site: 'https://console.groq.com/keys', note: 'Free plan, no card: 8,000 tokens per minute and 200,000 per day for each model. ALAQSYBA splits big work into small parts and waits between them.' },
    openrouter: { name: 'OpenRouter', type: 'openai', base: 'https://openrouter.ai/api/v1', env: 'OPENROUTER_API_KEY', billing: 'mixed', site: 'https://openrouter.ai/keys', note: 'ALAQSYBA uses only the free router here: 50 requests a day, answered by whichever free model is available.' },
    ollama: { name: 'Ollama (on your computer)', type: 'openai', base: 'http://localhost:11434/v1', baseEnv: 'OLLAMA_URL', env: null, keyless: true, billing: 'local', site: 'https://ollama.com', note: 'Runs models on your own machine. Nothing leaves your computer.' }
  },
  // caps: text, image, pdf, audio, video, youtube, transcribe, json
  models: [
    { key: 'anthropic:claude-sonnet-5-6', provider: 'anthropic', model: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', caps: ['text', 'image', 'pdf', 'json'], ctx: 1000000, maxOut: 128000, think: 8000, effort: true, price: { in: 2, out: 10 } },
    { key: 'anthropic:claude-opus-5-6', provider: 'anthropic', model: 'claude-opus-5-6', label: 'Claude Opus 5.6', caps: ['text', 'image', 'pdf', 'json'], ctx: 1000000, maxOut: 128000, think: 8000, effort: true, price: { in: 4, out: 20 } },
    { key: 'anthropic:claude-haiku-5-5', provider: 'anthropic', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', caps: ['text', 'image', 'pdf', 'json'], ctx: 1000000, maxOut: 128000, think: 4000, effort: true, price: { in: 0.1, out: 0.5, over: { tokens: 100000, in: 0.5, out: 2.5 } } },
    { key: 'gemini:gemini-3.8-flash', provider: 'gemini', model: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', caps: ['text', 'image', 'pdf', 'audio', 'video', 'youtube', 'transcribe', 'json'], ctx: 1048576, maxOut: 65536, think: 8000, effort: true, price: { in: 0.75, out: 3.75, next: { from: '2027-01-01', in: 1.5, out: 7.5 } }, freeTier: true },
    { key: 'gemini:gemini-3.5-flash-lite', provider: 'gemini', model: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', caps: ['text', 'image', 'pdf', 'audio', 'video', 'youtube', 'transcribe', 'json'], ctx: 1048576, maxOut: 65536, think: 2000, price: { in: 0.3, out: 2.5 }, freeTier: true },
    { key: 'gemini:gemini-3.1-pro-preview', provider: 'gemini', model: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (paid only)', caps: ['text', 'image', 'pdf', 'audio', 'video', 'youtube', 'transcribe', 'json'], ctx: 1048576, maxOut: 65536, think: 8000, price: { in: 2, out: 12, over: { tokens: 200000, in: 4, out: 18 } }, paidOnly: true },
    { key: 'openai:gpt-5.4-mini', provider: 'openai', model: 'gpt-5.4-mini', label: 'GPT-5.4 mini', caps: ['text', 'image', 'json'], ctx: 272000, maxOut: 128000, think: 8000, effort: true, price: { in: 0.75, out: 4.5 }, tokenParam: 'max_completion_tokens' },
    // Replaces gpt-5-mini, which OpenAI shut down on 11 December 2026.
    { key: 'openai:gpt-6-luna', provider: 'openai', model: 'gpt-6-luna', label: 'GPT-6 Luna', caps: ['text', 'image', 'json'], ctx: 922000, maxOut: 128000, think: 4000, effort: true, price: { in: 0.1, out: 0.5, over: { tokens: 272000, in: 0.2, out: 0.75 } }, tokenParam: 'max_completion_tokens' },
    { key: 'groq:openai/gpt-oss-120b', provider: 'groq', model: 'openai/gpt-oss-120b', label: 'gpt-oss-120b on Groq', caps: ['text', 'json'], ctx: 131072, maxOut: 65536, think: 1500, effort: true, price: { in: 0.33, out: 0.71 }, freeTier: true, freeTpm: 8000, tokenParam: 'max_completion_tokens' },
    // Reads images. Its free plan allows only 1,000 answer tokens a minute (seen in a real reply on 26 December 2026), so it gets short tasks only.
    { key: 'groq:qwen/qwen3.8-27b', provider: 'groq', model: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B on Groq', caps: ['text', 'image', 'json'], ctx: 131072, maxOut: 16384, extra: { reasoning_format: 'hidden', reasoning_effort: 'none' }, price: { in: 0, out: 0 }, freeTier: true, freeTpm: 7000, freeOut: 1000, tokenParam: 'max_completion_tokens' },
    { key: 'groq:openai/gpt-oss-20b', provider: 'groq', model: 'openai/gpt-oss-20b', label: 'gpt-oss-20b on Groq', weak: true, caps: ['text', 'json'], ctx: 131072, maxOut: 65536, think: 1500, effort: true, price: { in: 0, out: 0 }, freeTier: true, freeTpm: 8000, tokenParam: 'max_completion_tokens' },
    { key: 'groq:whisper-large-v3', provider: 'groq', model: 'whisper-large-v3', label: 'Whisper large v3 on Groq', caps: ['transcribe-audio'], price: { in: 0, out: 0, perHour: 0.111 }, freeTier: true },
    // OpenRouter picks a free model for each request and never falls back to a paid one by itself.
    { key: 'openrouter:openrouter/free', provider: 'openrouter', model: 'openrouter/free', label: 'Free model through OpenRouter', weak: true, caps: ['text', 'json'], ctx: 32000, window: 32000, maxOut: 16000, think: 2000, price: { in: 0, out: 0 }, free: true },
    { key: 'ollama:qwen3:8b', provider: 'ollama', model: 'qwen3:8b', label: 'Qwen3 8B (local)', caps: ['text', 'json'], ctx: 32000, window: 32000, maxOut: 4000, price: { in: 0, out: 0 }, local: true }
  ],
  // The three AIs. Order = fallback order: free models first, paid ones last. Users can reorder in AI settings.
  // ALAQSYBA also tries any other free model that can do the task, so a saved order never hides a new free model.
  roles: {
    reasoning: { label: 'AI 1 — Reasoning tutor', models: ['groq:openai/gpt-oss-120b', 'gemini:gemini-3.8-flash', 'openrouter:openrouter/free', 'groq:openai/gpt-oss-20b', 'ollama:qwen3:8b', 'anthropic:claude-sonnet-5-6', 'openai:gpt-5.4-mini'] },
    multimodal: { label: 'AI 2 — Documents, images, video', models: ['gemini:gemini-3.8-flash', 'gemini:gemini-3.5-flash-lite', 'groq:qwen/qwen3.8-27b', 'groq:openai/gpt-oss-20b', 'groq:openai/gpt-oss-120b', 'openrouter:openrouter/free', 'ollama:qwen3:8b', 'anthropic:claude-sonnet-5-6', 'openai:gpt-5.4-mini'] },
    fast: { label: 'AI 3 — ALAQSYBA Core helper (quick, cheap tasks)', models: ['groq:openai/gpt-oss-20b', 'gemini:gemini-3.5-flash-lite', 'groq:openai/gpt-oss-120b', 'openrouter:openrouter/free', 'ollama:qwen3:8b', 'anthropic:claude-haiku-5-5', 'openai:gpt-6-luna'] },
    transcribe: { label: 'Speech to text', models: ['gemini:gemini-3.8-flash', 'groq:whisper-large-v3'] }
  }
};

function load() {
  const f = path.join(DATA, 'models.json');
  try { if (fs.existsSync(f)) { const o = JSON.parse(fs.readFileSync(f, 'utf8')); return { ...DEFAULT, ...o, providers: { ...DEFAULT.providers, ...(o.providers || {}) } }; } } catch (e) { console.error('models.json is invalid, using defaults:', e.message); }
  return DEFAULT;
}
const REG = load();
const model = (key) => REG.models.find((m) => m.key === key);
// Price of one request in USD per 1M tokens, after announced changes and long-prompt tiers.
function priceOf(m, inTok = 0, date = new Date()) {
  let p = m.price || {};
  if (p.next && date >= new Date(p.next.from + 'T00:00:00Z')) p = { ...p, ...p.next };
  if (p.over && inTok > p.over.tokens) p = { ...p, ...p.over };
  return { in: p.in || 0, out: p.out || 0, perHour: p.perHour || 0 };
}
const providerBase = (p) => { const pr = REG.providers[p]; return (pr.baseEnv && process.env[pr.baseEnv]) || pr.base; };
module.exports = { REG, model, providerBase, priceOf };
