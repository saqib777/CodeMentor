"""
CodeMentor backend - v1 (IDE + AI tutor, the two features in scope)

Two endpoints:
  /execute  - runs learner code, returns stdout/stderr
  /tutor    - called when the code is wrong; returns an AI diagnosis
              and hint (never the working solution)
  /exercises - lists available exercises for the frontend dropdown
"""

import asyncio
import codeop
import codecs
import signal
import threading
import time
import subprocess
import sys
import tempfile
import os
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv

from exercises import EXERCISES
from tutor_engine import ask_tutor, ask_chat, ask_nudge, ask_review, stream_chat, extract_error_line

# When packaged, the installed app keeps the API key in a per-user file and tells
# us where it is. In development this just finds backend/.env as before.
_env_file = os.environ.get("CODEMENTOR_ENV_FILE")
if _env_file:
    load_dotenv(_env_file)
else:
    load_dotenv()
# Fallback location, in case the project folder will not let a .env file be created:
load_dotenv(os.path.join(os.path.expanduser("~"), ".codementor.env"))

# True inside the PyInstaller-built backend, where sys.executable is the backend
# program itself rather than a plain Python interpreter.
FROZEN = getattr(sys, "frozen", False)

# Must match BUILD in frontend/src/App.tsx - the app warns if the two differ (a stale backend).
BUILD_ID = "2026-11-05.1"

AI_DOWN_MESSAGE = (
    "The AI tutor isn't reachable right now - check your internet connection and "
    "that GROQ_API_KEY is set. Your code still runs normally."
)


def _safe_tutor(exercise, code, run_result, attempt_count, depth, strictness):
    """ask_tutor, but a failed AI call (offline, bad key, rate limit) must never
    take the run result down with it - the learner should still see their output."""
    try:
        return ask_tutor(exercise, code, run_result, attempt_count, depth, strictness)
    except Exception as exc:  # noqa: BLE001 - deliberately broad, logged below
        print(f"[tutor] AI call failed: {exc!r}", file=sys.stderr, flush=True)
        stderr = run_result.get("stderr", "")
        return {
            "diagnosis": "",
            "hint": AI_DOWN_MESSAGE,
            "ghost_hint": None,
            "encouragement": "",
            "line": extract_error_line(stderr),
            "severity": "major" if stderr else "minor",
            "tutor_error": True,
        }

app = FastAPI(title="CodeMentor Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

EXECUTION_TIMEOUT_SECONDS = 5


class RunRequest(BaseModel):
    code: str


class RunResult(BaseModel):
    stdout: str
    stderr: str
    exit_code: int
    timed_out: bool


class TutorRequest(BaseModel):
    exercise_id: str | None = None  # None = free-type mode, no set exercise
    code: str
    attempt_count: int
    explanation_depth: str = "brief"  # "brief" | "detailed"
    hint_strictness: str = "normal"  # "strict" | "normal" | "lenient"


class ChatTurn(BaseModel):
    role: str  # "user" | "assistant"
    text: str


class ChatRequest(BaseModel):
    exercise_id: str | None = None  # None = free-type mode, no set exercise
    code: str
    question: str
    history: list[ChatTurn] = []


class LiveHintRequest(BaseModel):
    exercise_id: str | None = None
    code: str
    error: str  # the syntax error message /check already found
    explanation_depth: str = "brief"
    hint_strictness: str = "normal"


class NudgeRequest(BaseModel):
    exercise_id: str | None = None
    code: str
    last_error: str | None = None
    history: list[ChatTurn] = []


@app.get("/health")
def health():
    return {"status": "ok", "version": BUILD_ID}


@app.post("/check")
def check_syntax(req: RunRequest):
    """
    Live-typing syntax check. Deliberately does NOT execute the code (no
    subprocess, no input() hangs, no side effects) - it only asks "is this
    valid Python so far?" using the same incomplete-vs-invalid distinction
    the Python REPL itself uses (codeop.compile_command): a line like
    "for x in y:" with no body yet is INCOMPLETE, not wrong, so it should
    stay silent instead of flashing red while the learner is mid-statement.
    """
    try:
        result = codeop.compile_command(req.code, "<input>", "exec")
    except (SyntaxError, OverflowError, ValueError) as e:
        return {"ok": False, "error": str(e), "line": getattr(e, "lineno", None)}
    if result is None:
        # A valid prefix of something larger - still being typed, not an error.
        return {"ok": True, "error": None, "line": None}
    return {"ok": True, "error": None, "line": None}


@app.get("/exercises")
def list_exercises():
    """Just enough info for the frontend dropdown - not the answer."""
    return [
        {
            "id": ex["id"],
            "title": ex["title"],
            "prompt": ex["prompt"],
            "starter_code": ex["starter_code"],
            "difficulty": ex.get("difficulty", "Easy"),
            "topic": ex.get("topic", ""),
        }
        for ex in EXERCISES.values()
    ]


def _child_env() -> dict:
    """Environment for the learner's program: no API key, UTF-8, unbuffered
    (so a prompt like input("Name: ") shows up before the program waits)."""
    env = {k: v for k, v in os.environ.items() if k != "GROQ_API_KEY"}
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    env["PYTHONUNBUFFERED"] = "1"
    return env


def _runner_cmd(script_path: str) -> list:
    # Packaged: the backend program doubles as the interpreter (see run_server.py).
    if FROZEN:
        return [sys.executable, "--run-script", script_path]
    # Development: use the real interpreter. A Windows venv's python.exe is a
    # small launcher that starts the real one as a CHILD process, which is exactly
    # what made a timed-out infinite loop survive being killed.
    return [getattr(sys, "_base_executable", None) or sys.executable, script_path]


def _spawn(cmd: list, interactive: bool) -> subprocess.Popen:
    kwargs: dict = {}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP
    else:
        kwargs["start_new_session"] = True  # own process group, so the whole tree can be killed
    return subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE if interactive else subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        env=_child_env(),
        **kwargs,
    )


def _kill_tree(proc: subprocess.Popen) -> None:
    """Kill the program AND anything it started. Killing only the direct child
    can leave a grandchild running forever, still holding the output pipes open -
    which makes the backend wait on it forever and look 'unreachable'."""
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                capture_output=True, timeout=5, creationflags=subprocess.CREATE_NO_WINDOW,
            )
        else:
            os.killpg(proc.pid, signal.SIGKILL)
    except Exception:  # noqa: BLE001
        pass
    try:
        proc.kill()
    except Exception:  # noqa: BLE001
        pass


def _write_script(code: str) -> str:
    with tempfile.NamedTemporaryFile(mode="w", suffix=".py", delete=False, encoding="utf-8") as f:
        f.write(code)
        return f.name


def _run_python(code: str) -> dict:
    """Run a program to completion with no input available (stdin is closed, so
    input() fails at once with EOFError) and a hard time limit."""
    script_path = _write_script(code)
    timed_out = False
    proc = _spawn(_runner_cmd(script_path), interactive=False)
    try:
        try:
            out, err = proc.communicate(timeout=EXECUTION_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            timed_out = True
            _kill_tree(proc)
            try:
                out, err = proc.communicate(timeout=3)
            except subprocess.TimeoutExpired:
                out, err = b"", b""  # never wait on a stuck pipe
    finally:
        try:
            os.unlink(script_path)
        except OSError:
            pass

    stdout = (out or b"").decode("utf-8", "replace")
    stderr = (err or b"").decode("utf-8", "replace")
    if timed_out:
        stderr += "\n[Execution timed out]"
    return {
        "stdout": stdout.strip(),
        "stderr": stderr.strip(),
        "exit_code": -1 if timed_out else proc.returncode,
        "timed_out": timed_out,
    }


# Interactive runs (a real terminal: the program can ask for input).
IDLE_LIMIT_SECONDS = 20      # no output and no typing for this long -> stop it
MAX_TOTAL_SECONDS = 120
MAX_OUTPUT_CHARS = 200_000


@app.websocket("/ws/run")
async def ws_run(ws: WebSocket):
    await ws.accept()
    try:
        first = await ws.receive_json()
    except WebSocketDisconnect:
        return
    script_path = _write_script(first.get("code", ""))
    proc = _spawn(_runner_cmd(script_path), interactive=True)
    loop = asyncio.get_running_loop()
    events: asyncio.Queue = asyncio.Queue()

    def reader(stream, name):
        try:
            while True:
                chunk = stream.read1(4096) if hasattr(stream, "read1") else stream.read(4096)
                if not chunk:
                    break
                loop.call_soon_threadsafe(events.put_nowait, (name, chunk))
        finally:
            loop.call_soon_threadsafe(events.put_nowait, (name, None))

    for stream, name in ((proc.stdout, "stdout"), (proc.stderr, "stderr")):
        threading.Thread(target=reader, args=(stream, name), daemon=True).start()

    state = {"last": time.monotonic(), "stopped": False}

    def write_stdin(text: str) -> None:
        try:
            proc.stdin.write(text.encode("utf-8"))
            proc.stdin.flush()
        except Exception:  # noqa: BLE001 - program already finished
            pass

    async def listen():
        try:
            while True:
                msg = await ws.receive_json()
                kind = msg.get("type")
                if kind == "input":
                    state["last"] = time.monotonic()
                    await loop.run_in_executor(None, write_stdin, str(msg.get("text", "")) + "\n")
                elif kind == "keepalive":
                    state["last"] = time.monotonic()
                elif kind == "stop":
                    state["stopped"] = True
                    _kill_tree(proc)
        except WebSocketDisconnect:
            state["stopped"] = True
            _kill_tree(proc)
        except Exception:  # noqa: BLE001
            pass

    listener = asyncio.create_task(listen())
    decoders = {n: codecs.getincrementaldecoder("utf-8")("replace") for n in ("stdout", "stderr")}
    collected = {"stdout": [], "stderr": []}
    open_streams, total_chars, timed_out, truncated = 2, 0, False, False
    started = time.monotonic()
    killed_at = None

    try:
        while open_streams > 0:
            try:
                name, chunk = await asyncio.wait_for(events.get(), timeout=0.5)
            except asyncio.TimeoutError:
                now = time.monotonic()
                if killed_at is None and (now - state["last"] > IDLE_LIMIT_SECONDS or now - started > MAX_TOTAL_SECONDS):
                    timed_out = True
                    killed_at = now
                    _kill_tree(proc)
                if killed_at is not None and now - killed_at > 3:
                    break  # a straggler is holding the pipes open - stop waiting
                continue
            if chunk is None:
                open_streams -= 1
                continue
            text = decoders[name].decode(chunk)
            if not text:
                continue
            state["last"] = time.monotonic()
            collected[name].append(text)
            total_chars += len(text)
            await ws.send_json({"type": name, "data": text})
            if total_chars > MAX_OUTPUT_CHARS and killed_at is None:
                truncated = True
                killed_at = time.monotonic()
                _kill_tree(proc)
        exit_code = await loop.run_in_executor(None, lambda: proc.wait(timeout=3) if proc.poll() is None else proc.returncode)
    except WebSocketDisconnect:
        _kill_tree(proc)
        return
    except Exception:  # noqa: BLE001
        _kill_tree(proc)
        exit_code = -1
    finally:
        listener.cancel()
        try:
            os.unlink(script_path)
        except OSError:
            pass

    stderr_text = "".join(collected["stderr"])
    if timed_out:
        stderr_text += "\n[Execution timed out - no output or typing for a while]"
    elif truncated:
        stderr_text += "\n[Stopped - too much output]"
    elif state["stopped"]:
        stderr_text += "\n[Stopped]"
    try:
        await ws.send_json({
            "type": "exit",
            "exit_code": exit_code,
            "timed_out": timed_out,
            "stopped": state["stopped"],
            "stdout": "".join(collected["stdout"]).strip(),
            "stderr": stderr_text.strip(),
        })
        await ws.close()
    except Exception:  # noqa: BLE001
        pass


@app.post("/execute", response_model=RunResult)
def execute(req: RunRequest):
    """
    NOT a hardened sandbox - a plain subprocess with a timeout. Fine for
    a solo local dev tool, not fine for running untrusted code from more
    than one user. Flagged so it isn't forgotten before any hosted version.
    """
    result = _run_python(req.code)
    return RunResult(**result)


def _evaluate(exercise_id, code, run_result, attempt_count, depth, strictness) -> dict:
    """Grade a finished run and, if it isn't right, ask the tutor. No code is run here."""
    if not run_result["stderr"]:
        try:
            compile(code, "<code>", "exec")
        except SyntaxError as exc:
            run_result["stderr"] = f"SyntaxError: {exc.msg} (line {exc.lineno})"
    if exercise_id is None:
        # Free typing: nothing to grade against. Only involve the AI if it errored.
        if not run_result["stderr"]:
            return {"correct": True, "run_result": run_result}
        response = _safe_tutor(None, code, run_result, attempt_count, depth, strictness)
        return {"correct": False, "run_result": run_result, **response}

    if exercise_id not in EXERCISES:
        raise HTTPException(status_code=404, detail="Unknown exercise")
    exercise = EXERCISES[exercise_id]
    if run_result["stdout"].strip() == exercise["expected_stdout"].strip() and not run_result["stderr"]:
        return {"correct": True, "run_result": run_result}
    response = _safe_tutor(exercise, code, run_result, attempt_count, depth, strictness)
    return {"correct": False, "run_result": run_result, **response}


@app.post("/tutor")
def tutor(req: TutorRequest):
    """Run the code (no input available) and grade it. Used by the API and as a fallback."""
    run_result = _run_python(req.code)
    return _evaluate(req.exercise_id, req.code, run_result, req.attempt_count,
                     req.explanation_depth, req.hint_strictness)


class EvaluateRequest(BaseModel):
    exercise_id: str | None = None
    code: str
    stdout: str = ""
    stderr: str = ""
    exit_code: int = 0
    timed_out: bool = False
    attempt_count: int = 1
    explanation_depth: str = "brief"
    hint_strictness: str = "normal"


@app.post("/evaluate")
def evaluate(req: EvaluateRequest):
    """Grade a run the frontend already did interactively over /ws/run."""
    run_result = {"stdout": req.stdout.strip(), "stderr": req.stderr.strip(),
                  "exit_code": req.exit_code, "timed_out": req.timed_out}
    return _evaluate(req.exercise_id, req.code, run_result, req.attempt_count,
                     req.explanation_depth, req.hint_strictness)


@app.post("/live_hint")
def live_hint(req: LiveHintRequest):
    """
    Called only after /check already confirmed a genuine (not just
    "still typing") syntax error. Feeds the AI that exact error as if it
    were a stderr result - WITHOUT actually executing the code - so live
    mode gets a real diagnosis/hint/ghost_hint instead of a bare Python
    error string, while still never running anything on every keystroke.
    """
    exercise = EXERCISES.get(req.exercise_id) if req.exercise_id else None
    synthetic_run_result = {
        "stdout": "",
        "stderr": req.error,
        "exit_code": 1,
        "timed_out": False,
    }
    response = _safe_tutor(
        exercise,
        req.code,
        synthetic_run_result,
        1,  # live hints always use the gentlest hint level
        req.explanation_depth,
        req.hint_strictness,
    )
    return response


class ReviewRequest(BaseModel):
    exercise_id: str | None = None
    code: str
    explanation_depth: str = "brief"
    history: list[ChatTurn] = []


@app.post("/review")
def review(req: ReviewRequest):
    """Line-by-line live review of the whole program (every problem at once)."""
    exercise = EXERCISES.get(req.exercise_id) if req.exercise_id else None
    try:
        return ask_review(exercise, req.code, req.explanation_depth,
                          [{"role": t.role, "text": t.text} for t in req.history])
    except Exception as exc:  # noqa: BLE001
        print(f"[review] AI call failed: {exc!r}", file=sys.stderr, flush=True)
        return {"items": [], "next_step": "", "tutor_error": True}


@app.post("/nudge")
def nudge(req: NudgeRequest):
    """
    A proactive check-in, not a response to a question - called by the
    frontend after the learner's been idle for a while, so the tutor can
    speak up first instead of only ever waiting to be asked.
    """
    exercise = EXERCISES.get(req.exercise_id) if req.exercise_id else None
    try:
        reply = ask_nudge(exercise, req.code, req.last_error, [{"role": t.role, "text": t.text} for t in req.history])
    except Exception as exc:  # noqa: BLE001
        # A proactive nudge nobody asked for should fail silently, not nag about errors.
        print(f"[nudge] AI call failed: {exc!r}", file=sys.stderr, flush=True)
        reply = ""
    return {"reply": reply}


@app.post("/chat_stream")
def chat_stream(req: ChatRequest):
    """Same as /chat, but streamed: the first words arrive in about a second."""
    exercise = None
    if req.exercise_id is not None:
        if req.exercise_id not in EXERCISES:
            raise HTTPException(status_code=404, detail="Unknown exercise")
        exercise = EXERCISES[req.exercise_id]
    history = [{"role": t.role, "text": t.text} for t in req.history]

    def pieces():
        try:
            yield from stream_chat(exercise, req.code, req.question, history)
        except Exception as exc:  # noqa: BLE001
            print(f"[chat_stream] AI call failed: {exc!r}", file=sys.stderr, flush=True)
            yield AI_DOWN_MESSAGE

    return StreamingResponse(pieces(), media_type="text/plain; charset=utf-8")


@app.post("/chat")
def chat(req: ChatRequest):
    """Freeform question from the learner, asked anytime, not tied to Run."""
    history = [{"role": t.role, "text": t.text} for t in req.history]
    exercise = None
    if req.exercise_id is not None:
        if req.exercise_id not in EXERCISES:
            raise HTTPException(status_code=404, detail="Unknown exercise")
        exercise = EXERCISES[req.exercise_id]
    try:
        reply = ask_chat(exercise, req.code, req.question, history)
    except Exception as exc:  # noqa: BLE001
        print(f"[chat] AI call failed: {exc!r}", file=sys.stderr, flush=True)
        return {"reply": AI_DOWN_MESSAGE, "tutor_error": True}
    return {"reply": reply}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
