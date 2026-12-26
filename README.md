<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="public/img/logo-gold.png"><img src="public/img/logo.png" width="420" alt="ALAQSYBA"></picture></p>

<p align="center"><b>Your own AI learning platform. Upload a textbook, slides or a lecture, and get a course built from it.</b></p>

ALAQSYBA reads the material you give it, breaks it into lessons, explains every idea from zero, and then checks whether you understood it. It adds practice, exams, spaced review and a tutor that answers from your own sources and shows where each answer came from.

It runs on your computer. Your files, answers and notes stay there in one folder. The AI features work on free plans, and paid models are switched off by default.

![Home screen with demo data](docs/screenshots/1-home.png)

<sub>All screenshots show demo data and a mock AI.</sub>

## Contents

- [What it does](#what-it-does)
- [Screenshots](#screenshots)
- [How to run it](#how-to-run-it)
- [Which AI is free](#which-ai-is-free)
- [Architecture](#architecture)
- [Privacy and security](#privacy-and-security)
- [Settings](#settings)
- [Tests](#tests)
- [Known limitations](#known-limitations)

## What it does

**Reads your material.** PDF, PowerPoint (with speaker notes), Word, EPUB, Excel and CSV, text and Markdown, images, audio, video, web pages and YouTube links. Text files are read on your computer without any AI. Scanned pages, audio and video need an AI model that can see or hear.

**Builds a course.** It finds the concepts and what depends on what, then arranges them into modules and lessons. You choose the level, from "Start from zero" to "Research level", and the style: intuitive, formal, visual, step-by-step derivation, Socratic questions and others. You can later ask it to skip, add or reorder topics.

**Writes lessons that explain.** A lesson can include the idea in plain words, an analogy, the steps, formulas with a calculator for your own numbers, an interactive graph, worked examples revealed one step at a time, common mistakes, the precise academic version, and a short check. Anything that is not in your sources is labelled as an added explanation.

**Makes you practise.** Multiple choice, true/false, matching, numeric, fill-in and open questions. Three right answers in a row raise the level; two wrong ones lower it. Numbers and formulas are checked by a maths library, not by an AI: `3/4`, `sqrt(2)` and `2*pi` all work as answers.

**Brings things back at the right time.** Missed questions and flashcards return on a spaced schedule. Mistakes are grouped by the concept behind them, and mastery is measured from your answers, not from opening pages.

**Answers questions.** The tutor searches your library first and cites the page, slide or timestamp it used.

**Includes labs that need no AI at all:**

| Lab | What is inside |
|---|---|
| Calculus | derivatives, simplification, graphs, integrals and limits (SymPy in the browser) |
| Statistics | distributions, central limit theorem, confidence intervals, hypothesis tests |
| Econometrics | OLS with standard errors, robust errors, F test, Breusch–Pagan, VIF, Durbin–Watson |
| Code | Python and SQL running inside your browser |

There are also a knowledge map, notes with Markdown and formulas, timed exams with a report, and a video studio that plays narrated storyboards.

## Screenshots

| Library | Practice |
|---|---|
| ![Library](docs/screenshots/4-library.png) | ![Practice](docs/screenshots/3-practice.png) |

| Sign in | Phone |
|---|---|
| ![Sign-in page](docs/screenshots/5-login.png) | <img src="docs/screenshots/6-phone.png" width="260" alt="Home screen on a phone"> |

<details>
<summary><b>A full lesson page</b></summary>

![Lesson: simple linear regression](docs/screenshots/2-lesson.png)

</details>

## How to run it

You need [Node.js](https://nodejs.org) 22.13 or newer. There is no separate database to install and nothing to compile.

### Windows, without a terminal

1. Install Node.js.
2. Download this repository (**Code → Download ZIP**) and unpack it.
3. Double-click **Install ALAQSYBA.cmd**.

The installer downloads the components, makes ALAQSYBA start by itself when you sign in to Windows, and puts an icon on the desktop. After that you only need the icon. Administrator rights are not required.

If you move the folder, run the installer again. **Uninstall ALAQSYBA.cmd** removes the autostart and the icon and keeps your data. If something goes wrong, look in `data/lumen.log`.

### From a terminal

```bash
git clone https://github.com/AIDAIBAKdatascience/ALAQSYBA.git
cd ALAQSYBA
npm install
npm start
```

Open http://127.0.0.1:3000 and create your account. The first account is the owner; after that, sign-up is closed.

ALAQSYBA has been developed and tested on Windows. The server is plain Node.js and should also run on macOS and Linux, but that has not been tested.

### Just look around

```bash
npm run demo
```

This opens a demo on http://127.0.0.1:3100 with a mock AI and throwaway data. No keys are needed.

### Switch on the AI

1. Get a free key at [console.groq.com/keys](https://console.groq.com/keys). No card is needed.
2. In the app, open **Settings → AI models and keys**, paste the key and press **Save**, then **Test**.
3. Upload something in **My library** and press **Build a course**.

### Use it on your phone

The computer must be on, and the phone reaches it through a private network:

1. Install [Tailscale](https://tailscale.com) on both devices and sign in to the same account.
2. On the computer, run `tailscale serve --bg 3000` once.
3. Open the printed `https://…ts.net` address on the phone and choose "Add to Home screen".

`tailscale serve reset` switches it off. Avoid public tunnels: they let the whole internet reach your sign-in page.

## Which AI is free

**You can use ALAQSYBA without paying.** The setting **Allow paid models** is off by default, and while it is off a paid model is never called, whatever keys you have added. One free Groq key is enough for courses, lessons, quizzes and the tutor when your files contain text.

| Provider | What it is used for | Free plan | Key |
|---|---|---|---|
| **Groq** (gpt-oss-120b, gpt-oss-20b) | courses, lessons, tutor, quizzes, flashcards | no card; 8,000 tokens a minute and 200,000 a day per model | [get one](https://console.groq.com/keys) |
| **Groq** (Qwen, Whisper) | short image tasks; speech to text for files up to 25 MB | same free key | same key |
| **Google Gemini** (Flash, Flash-Lite) | scanned pages, images, audio, video, YouTube | free tier; Google may use prompts to improve its products | [get one](https://aistudio.google.com/apikey) |
| **OpenRouter** (free router) | backup for text tasks | 50 requests a day | [get one](https://openrouter.ai/keys) |
| **Ollama** | text tasks on your own computer | free and offline, needs a capable machine | not needed |
| **ALAQSYBA Core** | search, answer checking, review schedule, labs | built in, not generative AI | not needed |

Limits were checked in December 2026 and may change; the providers' own pages have the last word. Paid providers can be connected too, but only if you add a key and allow paid models yourself. There are daily and monthly budgets, and expensive calls ask for confirmation.

### What happens when a free limit runs out

- Large sources are split into parts that fit the limit, and the app waits between them. In one real run, a course from six lecture PDFs (about 100,000 characters) took around two and a half minutes on Groq alone and cost nothing.
- When one model reaches its daily limit, it rests until the limit resets and the next free model takes over. The app does not keep knocking.
- Finished parts are saved, so **Retry** continues from where it stopped.

**Usage and costs** lists every AI call with its model, tokens and cost.

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>plain JavaScript, KaTeX, graphs"] -->|"/api"| S["Express server"]
  S --> C["Core, no AI<br/>search, grading support, review, statistics"]
  S --> J["Background jobs<br/>read files, build courses, write lessons"]
  S --> G["AI gateway<br/>free first, budgets, fallback"]
  J --> G
  C --> D[("SQLite<br/>full-text search")]
  J --> D
  G --> P["Groq, Gemini, OpenRouter"]
  G --> O["Ollama<br/>on your computer"]
```

| Part | Technology |
|---|---|
| Server | Node.js, Express 4 |
| Database | SQLite built into Node.js, with FTS5 full-text search |
| Front end | plain JavaScript and CSS, no framework and no build step |
| Formulas and maths | KaTeX, math.js |
| Diagrams | Mermaid |
| Python and SQL in the browser | Pyodide, sql.js |
| Reading documents | pdf.js, pdf-lib, JSZip |

```
server/
  index.js          routes, sign-in, security headers, static files
  core.js           search, text chunks, spaced repetition, mastery, statistics (no AI)
  jobs.js           background queue: read a document, build a course, write a lesson
  prompts.js        every AI prompt in one place
  db.js             database schema
  env.js            settings and encryption of stored keys
  backup.js         daily copy of the database
  docs/             readers for each file type, safe downloading of links
  ai/registry.js    providers, models, limits and the order they are tried in
  ai/adapters.js    one adapter per API format
  ai/gateway.js     chooses a model, fits the request to its limit, handles fallback
public/             the interface
scripts/            Windows installer, background runner, desktop icon
test/               automated tests and the demo server
```

**How a lesson is made**

1. A document is read and cut into chunks, each with a location such as `p. 12`, `slide 4` or `00:12:30`.
2. For a lesson, the search picks the relevant chunks and labels them `[S1]`, `[S2]` and so on.
3. The gateway looks for the first free model that has a key, can do the task and is not resting after a limit. It shortens the request to fit that model.
4. The check questions are solved a second time by an AI model, and questions where the two answers disagree are dropped. If that second pass could not run, the lesson says so.
5. The lesson is saved, so opening it again costs nothing.

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Privacy and security

- Everything is stored in the `data` folder: the database, your files and the encryption key. The folder is excluded from Git.
- API keys are encrypted with AES-256-GCM. They are never sent back to the browser, logged or exported.
- For an AI task, only the relevant excerpts go to the provider. For scans, audio and video, the pages or the file itself are sent. With Ollama nothing leaves your computer.
- By default the server listens only on your own computer (`127.0.0.1`).
- Passwords are hashed with scrypt, and repeated wrong passwords are limited.
- Links you import cannot be used to reach your private network.
- Code from the playground runs in your browser, never on the server.
- The database is copied once a day to `data/backups`, and seven days are kept. Copy the `data` folder to another disk from time to time as well.

## Settings

Everything has a working default, so this section is optional. Copy `.env.example` to `.env` to change something.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | port of the site |
| `HOST` | `127.0.0.1` | `0.0.0.0` only behind HTTPS on a server |
| `LUMEN_DATA` | `./data` | where the database and files live |
| `LUMEN_SECRET` | generated | text used to encrypt stored API keys |
| `LUMEN_ALLOW_SIGNUP` | `false` | let other people create accounts |
| `LUMEN_MAX_UPLOAD_MB` | `500` | largest file |

The `LUMEN_` prefix comes from the project's first name and is kept so that existing installations continue to work.

## Tests

```bash
npm test
```

The 40 automated tests cover the main path from upload to exam, the free limits, fallback between providers, budgets, sign-in, safe link import and backups. They use a mock AI and local imitations of the providers, so they need no keys and cost nothing.

## Known limitations

- With a real key, only Groq has been tried so far, for building courses and writing lessons. The other providers are tested against local imitations of their APIs. Press **Test** next to a provider before relying on it.
- Free models make mistakes. Compare important formulas with the source linked in the lesson.
- The video studio plays in the browser and cannot export MP4 files yet.
- The interface is in English.
- Old `.ppt`, `.doc` and `.xls` files must first be saved in the new format.
- It is built for one person or a small group: one server process and one SQLite database.

## Rights

Created by [AIDAIBAKdatascience](https://github.com/AIDAIBAKdatascience). No open-source licence has been chosen yet, so all rights to the code, name, logo and illustrations are reserved.
