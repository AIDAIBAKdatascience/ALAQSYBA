# ALAQSYBA architecture

## Layout

```
server/
  index.js        Express app: auth, security headers, all /api routes, static files
  db.js           SQLite schema (built-in node:sqlite, FTS5), helpers id/now/J
  env.js          .env loader, AES-256-GCM encrypt/decrypt for stored keys
  jobs.js         Background job queue in SQLite: process_doc, build_course, gen_lesson
  core.js         ALAQSYBA Core (no AI): search, chunking, spaced repetition, mastery, stats
  prompts.js      Every AI prompt, teaching levels and styles, tutor modes
  docs/extract.js Extractors: pdf, pptx, docx, epub, xlsx, text, website, transcripts
  ai/registry.js  Providers, models, prices, capabilities, role order (override: data/models.json)
  ai/adapters.js  HTTP adapters: Anthropic, Gemini (+ Files API), OpenAI-compatible, Whisper
  ai/gateway.js   run/runJSON: candidate selection, budget, fallback, cooldowns, usage log
public/
  index.html      Shell; loads KaTeX and math.js from /vendor
  style.css       Design tokens and every component
  js/core.js      window.L: api(), markdown+KaTeX, plots, visuals, question cards, grading
  js/stats.js     Distributions, special functions, OLS, Breusch–Pagan, VIF, CSV parser
  js/app.js       Router and views: home, library, reader, courses, lesson, tutor, practice,
                  exams, review, map, notes, settings, usage, data
  js/tools.js     Calculus lab, statistics playground, econometrics lab, code playground,
                  flashcards, mistake notebook, video studio
test/
  e2e.test.js     API tests with a mock provider (npm test)
  freeplan.test.js Free limits: sizing, waiting, resuming, two-part lessons, free by default (npm test)
  safety.test.js   Link import, login limits, uploads, backup, app files (npm test)
  providers.test.js Adapters, gateway and jobs against a local imitation of each provider's API (npm test)
  demo-server.js  Mock-AI server for clicking through the UI (npm run demo)
  smoke_browser.py Playwright pass over every screen against the demo server
```

## Data model (SQLite)

users, sessions · documents (file on disk under data/files, status, meta) · chunks (+ chunks_fts FTS5) with `loc` labels like `p. 12`, `slide 4`, `00:12:30` · jobs · courses (outline JSON) · lessons (generated lesson JSON per course+lesson) · progress (status, level, streak) · attempts (every answer, concept, confidence, time) · cards (Leitner box + due date) · chats (messages JSON) · notes · usage (every AI call with tokens, cost, error, fallback flag) · keys (encrypted) · settings (JSON per user) · activity (seconds per day) · videos (storyboards) · cooldowns (models resting after a limit) · ai_cache (OCR text per page and digests, so a retry does not pay twice; deleted with the document).

## Request flow for an AI task

1. Route builds a prompt from `prompts.js`, adding source excerpts from `core.search` (FTS5, bm25) labelled `[S1]…`.
2. `gateway.run({task, role, needs})` lists candidate models for the role (user order or registry default), drops those without a key, disabled, in cooldown, lacking a needed capability (pdf, image, audio, video) or paid when paid use is off / budget is spent.
3. Estimated cost above `confirmAbove` → HTTP 402 `{code:'confirm'}`; the browser asks and resends with `confirmed:true`. This is checked before every model, so falling back from a free model to an expensive one asks too. In a background job the job fails with `result.code = 'confirm'`, and `waitJob` asks and retries it with `confirmed:true`. `confirmBulk` asks once for work made of many calls.
4. Calls the adapter. On quota → cooldown until the quota resets (stored, so it survives a restart), next model. Rate → the wait the provider asks for (60 s by default); jobs pass `wait: true` and sit it out. Auth → 1 h. Server/network → one retry, then next model. Timeout, blocked or too large → next model. JSON cut off at the length limit → once more with twice the room.
   Adapters always stream (Node's fetch gives up after 5 minutes without response headers) and add `think` tokens to the output limit, because hidden reasoning counts as output.
   Small limits (`freeTpm`, `freeOut`, `window` in the registry): callers pass `build({chars, tight})`, and `plan(m)` makes a prompt that fits the model, counting prompt + reserved answer. `density` learns how many tokens the text really takes; a "Requested N" refusal is answered with a smaller request. `buckets` pace the calls. `minOut` is the shortest useful answer. Background outlines and lessons wait for a model that is not `weak`.
5. Logs to `usage`, including failed calls that produced tokens. `runJSON` parses tolerant JSON (fixes single LaTeX backslashes) and makes one repair call if needed.

## Documents

Upload → magic-byte validation → sha256 dedupe → job `process_doc`: extract → chunks with locations. PDF pages with under 25 characters of text are "sparse": they are cut out with pdf-lib in batches of 8 (fewer when a batch is over 14 MB) and sent to the multimodal role for OCR. Pages already read are kept when a later batch fails. Audio/video: Gemini inline (<14 MB, 20 MB after base64) or Files API; YouTube by URL; a transcript cut off at the output limit is continued from its last timestamp; Whisper on Groq (audio, MP4, WebM ≤25 MB) when Gemini is missing or fails. Transcripts become ~90-second chunks with timestamps.

## Courses and lessons

`build_course`: for big sources, digest 60k-character parts first, then the outline (modules, lessons, prerequisites, where in the sources). Lessons are written on demand by `gen_lesson` (intuition, analogy, steps, formulas with calculators, a visual spec, worked examples, mistakes, formal version, checks). Visual specs are rendered client-side (`vizEl`: function / parametric plots with sliders, bars, Mermaid diagrams).

## Grading

Multiple choice, true/false, matching, fill-in and numeric answers are graded in the browser (math.js evaluates expressions like `3/4`, `sqrt(2)`). Only free-text answers go to the AI. A wrong answer creates a review card and lands in the mistake notebook.

## Running without a terminal

`scripts/install-windows.ps1` registers a task at sign-in that runs `scripts/background.js` under `conhost --headless`. That keeper restarts the server when it stops; exit code 10 (port in use) means another copy runs, so it looks again every 30 s. `scripts/open.js` is the desktop icon. `public/sw.js` caches only the "not answering" page, never user data. `server/backup.js` makes the daily copy.

## Security

scrypt passwords, httpOnly SameSite=Lax session cookie, CSP header (scripts from self and cdn.jsdelivr.net for Pyodide/sql.js only), in-memory rate limits, link import through `docs/fetch-public.js` (every address checked at connect time and after each redirect), wrong-password limit per visitor, Secure cookie behind https, upload size limit, per-user ownership checks on every row, keys encrypted and never returned.
