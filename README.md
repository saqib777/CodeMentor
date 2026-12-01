# CodeMentor

**An AI-guided coding tutor IDE that teaches you to write code, and never writes it for you.**

![Platform](https://img.shields.io/badge/platform-Windows-blue)
![Electron](https://img.shields.io/badge/Electron-desktop-47848F)
![React](https://img.shields.io/badge/React-TypeScript-61DAFB)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688)
![License](https://img.shields.io/badge/license-MIT-green)

CodeMentor is a desktop IDE for learning Python. You type every line yourself in a real code editor,
while an AI tutor watches your code, explains what is wrong and why, and nudges you forward with hints,
short comments on the offending line and suggested next steps. It is built so that the tutor **cannot hand
you the solution**, which keeps the learning (the struggle of writing the code) with the learner.

It was developed as a final-year project for the Master of Computer Applications (MCA) programme at
Karnataka State Open University (KSOU), Mysuru.

---

## Table of contents

1. [Why CodeMentor](#why-codementor)
2. [Features](#features)
3. [Screenshots](#screenshots)
4. [How it works](#how-it-works)
5. [Architecture](#architecture)
6. [Tech stack](#tech-stack)
7. [Project structure](#project-structure)
8. [Getting started](#getting-started)
9. [Configuration](#configuration)
10. [Using the app](#using-the-app)
11. [Exercises](#exercises)
12. [Backend API reference](#backend-api-reference)
13. [Build the Windows installer](#build-the-windows-installer)
14. [Testing](#testing)
15. [Troubleshooting](#troubleshooting)
16. [Security and privacy](#security-and-privacy)
17. [Design decisions](#design-decisions)
18. [Known limitations](#known-limitations)
19. [Roadmap](#roadmap)
20. [License and author](#license-and-author)

---

## Why CodeMentor

Beginners grow by writing code themselves, getting stuck, and being guided out of it. Common tools miss that:

| Tool type | Good at | What is missing for a learner |
|---|---|---|
| AI assistants (Copilot, ChatGPT) | Fast, capable | They write the solution, so the thinking is skipped |
| Learning platforms (Codecademy, freeCodeCamp) | Structured lessons | Little help with the programs you write yourself |
| Editors with linters (VS Code) | Instant error marks | Report a rule, not why you went wrong |
| Human tutors | The best teaching | Not available on demand, at any hour |

CodeMentor combines the speed of an AI assistant, the instant feedback of a linter and the teaching style of a
tutor, without giving away the answer.

---

## Features

**Writing and running code**
- Real editor: the Monaco editor (the engine behind VS Code) with syntax highlighting.
- Starts in **free typing** mode (a blank editor), or open one of **22 guided exercises**.
- **Interactive terminal**: output streams live, `input()` works (type your answer in the terminal), a **Stop**
  button ends the program, and a **Clear** button resets the terminal.
- Runaway programs are stopped automatically (no output and no typing for 20 seconds, 120 seconds in total,
  or more than 200,000 characters of output), including anything they started.
- Open and save `.py` files with the native Windows dialogs, a file name with an unsaved marker, Save As with the
  operating system's overwrite warning, and `Ctrl+S`.

**Tabs like VS Code**
- One tab per program, each with its **own editor, terminal, chat and hints**.
- A program keeps running while you look at another tab (a pulsing dot shows which tabs are running).
- Exercises and opened files each open in a new tab; an untouched blank tab is reused.
- Shortcuts: `Ctrl+T` new tab, `Ctrl+W` close tab, `Ctrl+Tab` / `Ctrl+Shift+Tab` switch tabs.

**AI tutoring**
- **Run feedback**: after a run, the tutor returns a diagnosis, a hint, a short comment shown on the line, and
  encouragement. Hints become more specific on repeated attempts (strict / normal / lenient).
- **Live line-by-line review**: a moment after you stop typing, an instant syntax check marks real errors
  (unfinished code is not flagged), then the AI reviews **every line** and shows **all problems at once**
  with a highlighted line, a tooltip, a faded comment at the end of the line, and a `next:` suggestion.
- **Streaming chat** with conversation memory: replies start appearing within about a second.
- **Proactive check-ins**: if you pause (configurable from 10 seconds to 1 minute, or off), or change your code
  after a conversation, the tutor offers a short suggestion without being asked.
- **New-program detection** (free typing): replacing your code with an unrelated program clears the old hints.

**Exercises and progress**
- 22 exercises in four levels (Warm-up, Easy, Medium, Hard), graded by exact output.
- Completed exercises get a tick, are counted per level, and are remembered between launches.

**Desktop app polish**
- Themed UI with smooth, themed scroll bars, resizable panels, frameless window with its own title bar.
- Settings (when AI help runs, explanation depth, hint strictness, highlight colours, code font, check-in time)
  and layout are saved locally.
- Windows installer with the Python backend bundled inside (Python does not need to be installed to run it).

---

## Screenshots

Add your own screenshots to `docs/screenshots/` and they will show up here.

<!--
![Main window](docs/screenshots/main-window.png)
![Tabs with separate terminals](docs/screenshots/tabs.png)
![Live line-by-line review](docs/screenshots/live-review.png)
![Exercise picker](docs/screenshots/exercise-picker.png)
![Settings](docs/screenshots/settings.png)
-->

Suggested shots: the main window, two tabs with a program running in one, a line with a faded AI comment,
the exercise picker, and the settings panel.

---

## How it works

### The tutor never gives the answer

This is enforced in three layers, not left to the model's good behaviour:

1. **Prompts**: every tutoring prompt forbids writing or revealing working code.
2. **Response format**: the AI must reply in a fixed JSON shape that has **no code field**
   (`diagnosis`, `hint`, `ghost_hint`, `encouragement`, `line`, `severity`).
3. **Server-side guard**: any code fence (three backticks) in any AI text is replaced by
   `[code removed by guardrail]` before it reaches the learner, including inside streamed chat.

The short comment shown on a line (the "ghost hint") must **name the specific wrong part but not the fix**,
for example `# that + doesn't belong here`.

### What happens when you press Run

```mermaid
sequenceDiagram
    participant U as Learner
    participant UI as React interface
    participant API as FastAPI backend
    participant PY as Python process
    participant AI as Groq AI
    U->>UI: Run (Ctrl+Enter)
    UI->>API: WebSocket /ws/run with the editor text
    API->>PY: start the program
    PY-->>UI: output streams live (input() answered from the terminal)
    PY-->>API: program ends
    UI->>API: POST /evaluate (output and errors)
    API->>AI: diagnosis, hint, comment (only if something is wrong)
    AI-->>UI: structured feedback, shown on the line, in chat and in hints
    UI->>API: POST /review (all lines)
    AI-->>UI: every problem at once, plus a next step
```

Free typing counts as "correct" when the program runs without an error. Exercises are correct when the output
matches the expected output exactly (leading and trailing whitespace ignored).

### Live help while you type

1. **Instant check** (`/check`): uses Python's `codeop.compile_command`, the same test the Python shell uses to decide
   between "this is wrong" and "you are still typing". An unfinished `for` loop is **not** flagged. Nothing is executed.
2. **AI review** (`/review`): the whole program, with line numbers, goes to the fast model, which lists every problem
   (typos, undefined names, wrong calls, logic mistakes) plus a `next_step`.
3. If you keep typing while the AI is thinking, the answer is not thrown away: each comment is re-attached to its
   line by matching the line text. Typing removes only the comment on the line you are editing.

### Chat and check-ins

- Chat replies are streamed from `/chat_stream`; the last eight messages are sent as context.
- A check-in after a conversation reacts to what you changed; it only runs in the tab you are looking at.

---

## Architecture

```mermaid
flowchart TB
    E["Electron shell<br/>window, title bar, file dialogs, starts and stops the backend"]
    UI["React + TypeScript interface<br/>Monaco editor, tabs, terminal, chat, hints"]
    API["FastAPI backend (Python)<br/>127.0.0.1:8000"]
    PY["Python subprocess<br/>runs the learner's code"]
    AI["Groq API<br/>gpt-oss-120b and gpt-oss-20b"]
    LS[("localStorage<br/>settings, layout, completed exercises")]
    E --> UI
    UI <-->|"HTTP + WebSocket"| API
    API --> PY
    API --> AI
    UI --- LS
```

- The **Electron main process** (`frontend/electron/main.cjs`) starts the Python backend itself, frees port 8000 if an
  old backend is still running, stops the whole process tree on exit, allows only one running copy, and provides
  native open/save dialogs through a small preload bridge.
- In **development** the backend runs from `backend/venv`; in the **installed app** it is a bundled PyInstaller
  program (`codementor-backend.exe`) that doubles as the Python interpreter for the learner's code.
- The frontend is two React components: **Shell** (tab strip, window controls, shared settings and progress) and
  **Workspace** (one per tab; stays mounted while hidden so its program keeps running).

---

## Tech stack

| Layer | Technology | Role |
|---|---|---|
| Desktop shell | Electron | Window, native dialogs, process control |
| Interface | React, TypeScript, Vite | Tabs, terminal, chat, hints |
| Code editor | Monaco Editor | Editing, highlights, inline comments |
| Backend | Python, FastAPI, WebSockets, Uvicorn | Run code, check syntax, call the AI |
| AI | Groq API (`openai/gpt-oss-120b`, `openai/gpt-oss-20b`) | Feedback, live review, chat |
| Packaging | PyInstaller, electron-builder (NSIS) | One Windows installer |

AI model split: the larger model gives feedback after a **Run**; the smaller, faster model handles **chat, live review
and check-ins**. All calls use low reasoning effort and a token cap so replies are quick.

---

## Project structure

```
codementor/
|-- backend/
|   |-- main.py                  FastAPI app: endpoints, code execution, WebSocket terminal
|   |-- tutor_engine.py          AI prompts, tutoring, review, chat streaming, guardrails
|   |-- exercises.py             The 22 exercises (prompt, starter code, expected output)
|   |-- run_server.py            Entry point of the packaged backend (also runs learner scripts)
|   |-- build_backend.py         Builds the standalone backend with PyInstaller
|   |-- stdlib_for_learners.txt  Standard-library modules available to learners in the installed app
|   |-- requirements.txt
|   `-- .env.example             Template for your Groq key
|-- frontend/
|   |-- src/
|   |   |-- main.tsx             Mounts the React app
|   |   |-- App.tsx              The whole interface (Shell + Workspace)
|   |   |-- App.css              Main theme
|   |   `-- theme-extras.css     Tabs, scroll bars, badges
|   |-- electron/
|   |   |-- main.cjs             Electron main process
|   |   `-- preload.cjs          The small set of functions the interface may call
|   |-- build/icon.ico           App icon (optional, used by the installer build)
|   |-- setup-packaging.cjs      Adds installer settings to package.json
|   |-- package.json, tsconfig.json, vite.config.ts, index.html
|-- setup-first-time.bat         One-time setup (Python env, dependencies, key)
|-- run-codementor.bat           Clean start: rebuilds the screen and launches the app
|-- build-installer.bat          Builds the Windows installer
|-- check-update.bat             Lists missing or outdated project files
|-- EXPORT_GUIDE.txt             Installer steps and fixes
`-- README.md, LICENSE, .gitignore
```

---

## Getting started

### Prerequisites

- **Windows 10/11** (developed and tested on Windows 11)
- **Python 3.10 or newer** (tick "Add python.exe to PATH" when installing)
- **Node.js** (LTS)
- A free **Groq API key** from <https://console.groq.com> (needed for the AI tutor; the editor and terminal work without it)
- Internet access (for installing dependencies and for the AI)

### Quick start (recommended)

```text
1. Clone this repository
2. Double-click  setup-first-time.bat     (Python environment, dependencies, asks for your Groq key)
3. Double-click  run-codementor.bat       (starts the app)
```

`run-codementor.bat` stops any leftover backend, checks the project files, installs missing backend packages,
rebuilds the interface, and launches Electron. **You never start the backend by hand**; the app starts it.

### Manual setup

```bat
:: backend
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
cd ..

:: frontend
cd frontend
npm install
npm run build
npx electron .
```

Then create `backend\.env` with one line (see [Configuration](#configuration)).

The interface logo shows a build id (for example `2026-11-05.1`). The backend reports the same id at `/health`;
if they differ, the app shows a red banner saying one half is from an older update.

---

## Configuration

### Groq key

Create `backend/.env`:

```text
GROQ_API_KEY=your_key_here
```

If Windows will not let you create that file, put the same line in `%USERPROFILE%\.codementor.env`; the backend
reads it as a fallback. `.env` is git-ignored, so your key is never committed.

### Environment variables

| Variable | Purpose | Default |
|---|---|---|
| `GROQ_API_KEY` | Key for the AI tutor | none (AI features disabled) |
| `CODEMENTOR_MODEL` | Model for feedback after a Run | `openai/gpt-oss-120b` |
| `CODEMENTOR_FAST_MODEL` | Model for chat, live review, check-ins | `openai/gpt-oss-20b` |
| `CODEMENTOR_ENV_FILE` | Path of the key file (used by the installed app) | `backend/.env` |
| `CODEMENTOR_PORT` | Backend port (packaged backend) | `8000` |
| `CODEMENTOR_DEVTOOLS` | Set to `1` to open Electron developer tools | off |

### In-app settings (saved locally)

| Setting | Options |
|---|---|
| Error checking | After I click Run, or Live (as I type) |
| Explanation depth | Brief, Detailed |
| Hint strictness | Strict (stay conceptual longer), Normal, Lenient (get concrete sooner) |
| Highlight colours | Major and minor issue colours |
| Tutor check-in when I pause | Off, 10 s, 20 s, 40 s, 1 minute |
| Code font | Several monospace choices |

Settings, panel sizes and completed exercises live in the browser storage keys `codementor_settings`,
`codementor_layout` and `codementor_completed`.

---

## Using the app

1. **Start typing** in the blank editor, or click the mode button at the top and choose **Exercises**.
2. Press **Run** (or `Ctrl+Enter`). Output appears in the terminal; if the program asks for input, type the answer
   in the terminal and press Enter.
3. Read the tutor's hint in the chat and the Hints panel, and look for the **faded comment** and highlight on the line.
4. Ask the chat anything, for example "what should I do next?". The tutor sees your current code.
5. Open more tabs with `Ctrl+T`; each program keeps its own terminal.

| Shortcut | Action |
|---|---|
| `Ctrl+Enter` | Run the current tab |
| `Ctrl+S` | Save the file |
| `Ctrl+T` / `Ctrl+W` | New tab / close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |

---

## Exercises

22 exercises. The prompt of each one spells out the exact output format, because grading compares output.

| Level | Exercises |
|---|---|
| Warm-up (2) | Sum numbers 1 to 5, Check if a number is even |
| Easy (4) | FizzBuzz, Count the vowels, Reverse the word order, Factorial without math |
| Medium (9) | Palindrome checker, Primes up to 50, GCD and LCM, Caesar cipher, Word frequency, Binary search, Pairs that add up, Fast Fibonacci, Bubble sort pass by pass |
| Hard (7) | Group the anagrams, Roman numerals, Balanced brackets, Flatten a nested list, Spiral matrix, BankAccount class, Longest Collatz chain |

### Adding an exercise

Add an entry to `EXERCISES` in `backend/exercises.py`:

```python
"my_exercise": {
    "id": "my_exercise",
    "title": "My exercise",
    "difficulty": "Medium",          # Warm-up, Easy, Medium or Hard
    "topic": "Strings",
    "concept": "what the tutor should help the learner understand",
    "prompt": "What to build, including the exact output format.",
    "starter_code": "# starter code\n\n",
    "expected_stdout": "the exact output\n",
},
```

Run your own reference solution to produce `expected_stdout`, and make sure the starter code alone does not already
produce it. The expected output is never sent to the interface.

---

## Backend API reference

Base URL: `http://127.0.0.1:8000`

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | `{"status": "ok", "version": "<build id>"}` |
| GET | `/exercises` | Exercise list (id, title, prompt, starter code, difficulty, topic) |
| POST | `/execute` | Run code once with no input and a 5 second limit |
| POST | `/check` | Instant syntax check, no execution |
| POST | `/tutor` | Run code and grade it (non-interactive) |
| POST | `/evaluate` | Grade a run that already happened and get tutor feedback |
| POST | `/live_hint` | AI feedback for one syntax error |
| POST | `/review` | AI review of every line, plus a next step |
| POST | `/chat` | Chat reply as one JSON object |
| POST | `/chat_stream` | Chat reply as a text stream |
| POST | `/nudge` | A short proactive suggestion |
| WS | `/ws/run` | Interactive run (live output, input, stop) |

### WebSocket protocol (`/ws/run`)

Client to server:

```json
{"type": "start", "code": "name = input('Name: ')\nprint(name)"}
{"type": "input", "text": "Sam"}
{"type": "keepalive"}
{"type": "stop"}
```

Server to client:

```json
{"type": "stdout", "data": "Name: "}
{"type": "stderr", "data": "Traceback ..."}
{"type": "exit", "exit_code": 0, "timed_out": false, "stopped": false, "stdout": "...", "stderr": "..."}
```

### Example payloads

`POST /check`

```json
{"code": "for i in range(3):"}
```
```json
{"ok": true, "error": null, "line": null}
```
An unfinished block is `ok: true`; `def f(:` returns `ok: false` with the error and line.

`POST /evaluate`

```json
{"exercise_id": "fizzbuzz", "code": "...", "stdout": "1\n2", "stderr": "", "exit_code": 0, "timed_out": false, "attempt_count": 1}
```
```json
{"correct": false, "diagnosis": "...", "hint": "...", "ghost_hint": "# ...", "encouragement": "...", "line": 3, "severity": "minor"}
```
If the AI cannot be reached, the reply still contains the run result with `"tutor_error": true`.

`POST /review`

```json
{"items": [{"line": 4, "severity": "major", "problem": "...", "hint": "...", "ghost": "# ..."}], "next_step": "..."}
```

---

## Build the Windows installer

Requirements: the setup above, an internet connection, and a terminal run **as administrator** (needed when an
icon is embedded).

1. Make sure the app runs with `run-codementor.bat`.
2. Optional: put your icon at `frontend/build/icon.ico` (it must contain a 256x256 image).
3. Right-click `build-installer.bat` and choose **Run as administrator**. The first build can take 5 to 15 minutes.
4. The installer appears in `frontend/release/` as `CodeMentor Setup <version>.exe`.

What the script does: builds the backend into a standalone program with PyInstaller, installs the interface
dependencies, adds the installer settings (`setup-packaging.cjs`), and runs electron-builder.

On first launch the installed app offers to open its settings file (`%APPDATA%\CodeMentor\.env`) so you can paste
your Groq key. To bake **your own** key into an installer that stays on your machine, run
`set INCLUDE_KEY=1` before `build-installer.bat`. Never share an installer built that way.

In the installed app, learners' programs run on the Python bundled inside the backend, so Python is not required,
but only the standard-library modules listed in `backend/stdlib_for_learners.txt` are available (no numpy, requests, etc.).

The installer is unsigned, so Windows SmartScreen may show "unknown publisher": choose **More info**, then **Run anyway**.
Publish installers as a **GitHub Release**, not in the repository.

Full steps and fixes: see `EXPORT_GUIDE.txt`.

---

## Testing

CodeMentor was tested mainly by hands-on, exploratory testing against the running app, because most defects were
behaviour problems. A manual test plan of **121 test cases (135 steps) across 15 areas** was used (startup,
window controls, execution, live checking, tutor guardrails, exercises, chat, check-ins, settings, layout, file I/O,
backend API, resilience, performance, security), with the highest-priority cases run first.

Defects found by testing and fixed include: inline comments drawn in the wrong place, chat answering without
memory, a timed-out program that kept running and made the backend look unreachable, a stale backend answering
with old code, and a shortcut that ran an outdated copy of the code.

Quick API checks (while the app or backend is running):

```bat
curl http://127.0.0.1:8000/health
curl http://127.0.0.1:8000/exercises
```

---

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| The screen looks old, or a new feature is missing | Start with `run-codementor.bat` (it rebuilds the screen). Run `check-update.bat` to see which files are missing or old. The logo should show the current build id. |
| Red banner: backend is from an older update | An old backend is still running. Close the app, run `run-codementor.bat` (it stops leftovers), and reinstall requirements. |
| "Could not open the interactive terminal" | The `websockets` package is missing. Run `pip install -r requirements.txt` inside `backend\venv`, then restart. |
| The AI does not answer | Check `backend/.env` (or `%USERPROFILE%\.codementor.env`) contains a valid `GROQ_API_KEY`, and that you are online. The editor and terminal still work without it. |
| Replies feel slow | Look at the `[timing]` lines in the terminal that launched the app. Both models can be changed with `CODEMENTOR_MODEL` and `CODEMENTOR_FAST_MODEL`. |
| `EOFError` when a program asks for input | You are running an old build. The current terminal accepts typed input. |
| Installer build: "symbolic link" or "required privilege" error | Run `build-installer.bat` as administrator, or enable Windows Developer Mode. |
| Installer stops halfway | Close CodeMentor and `codementor-backend.exe` in Task Manager, uninstall the old version, and run the setup again. Check that antivirus did not quarantine the unsigned backend. |
| Port 8000 already in use | The app frees its own leftover backend at start. If another program uses 8000, close it. |

---

## Security and privacy

- **Your Groq key stays on your machine** (`backend/.env`, git-ignored). It is **not** passed to the process that
  runs learners' code.
- **Code you write is sent to Groq** when AI features are used (feedback, review, chat, check-ins). Do not paste
  secrets into the editor.
- Learners' programs run **locally with your user's permissions**. There is a time limit, an output limit and
  process-tree cleanup, but **no filesystem sandbox**. Do not run code you do not trust.
- The backend listens on `127.0.0.1` only.

---

## Design decisions

- **No database.** One user per installation and no need to keep code or chat between sessions, so the only
  stored data is a static exercise list and a few settings in browser storage. A future version with accounts
  would need a real schema.
- **`codeop` for live checking.** It separates "unfinished" from "wrong" the way the Python shell does, so the
  editor does not flash red on every half-typed line, and nothing is executed while you type.
- **A WebSocket for the terminal.** Output has to stream and input has to flow back to the running program.
- **Kill the whole process tree on timeout.** On Windows a virtual environment's `python.exe` starts the real Python
  as a child; killing only the parent left runaway programs alive and the backend waiting on them.
- **One Workspace per tab, kept mounted.** Every tab gets its own state, terminal and tutor session for free, and
  programs keep running while hidden.
- **Streaming chat plus a fast model at low reasoning effort.** Replies were taking more than five seconds.
- **A build id on both sides.** After several "my update isn't showing" problems, a visible id and a mismatch
  warning make a stale half obvious.

---

## Known limitations

- Python only. The AI features need internet access.
- Exercises are graded by matching output, so a hard-coded `print` can pass.
- In the installed app only the standard library is available to learners' programs.
- Developed and tested on Windows; macOS and Linux builds are not provided.
- The installer is unsigned.

## Roadmap

- Saved progress and learner accounts
- More languages beyond Python
- A guided curriculum, including a software-testing track
- Stronger grading with test cases instead of output matching only
- macOS and Linux builds, and a signed installer
- A teacher view of learner progress

---

## License and author

Released under the **MIT License** (see `LICENSE`).

**Mohammed Saqib**, MCA, Karnataka State Open University, Mysuru. Portfolio: <https://saqib777.github.io>

Thanks to the teams behind Monaco Editor, Electron, React, FastAPI and Groq.
