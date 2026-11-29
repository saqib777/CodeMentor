"""
The AI tutoring engine. Same logic validated in the standalone terminal
prototype - moved here unchanged so the backend can serve it to the IDE.

Design principles this file enforces:
1. The AI is never allowed to write working code - stated explicitly
   in the system prompt AND backstopped by a structural guardrail that
   strips any code fences from the response no matter what the model does.
2. Guidance escalates with attempt count rather than repeating itself.
3. Output is structured JSON so the no-code-field constraint is
   enforceable, not just requested.
"""

import json
import os
import time
import re
import groq
from groq import Groq

MODEL = os.environ.get("CODEMENTOR_MODEL", "openai/gpt-oss-120b")
# Chat, live review and check-ins need to feel instant, so they use the smaller,
# faster model. Run feedback keeps the bigger one.
FAST_MODEL = os.environ.get("CODEMENTOR_FAST_MODEL", "openai/gpt-oss-20b")


def _create(client, model, max_tokens, stream=False, **kwargs):
    """chat.completions.create, tuned for speed. gpt-oss models 'think' at medium
    effort by default, which adds seconds to every reply - low effort, no
    reasoning text and a token cap bring it down to about a second."""
    extra = {"max_completion_tokens": max_tokens}
    if model.startswith("openai/gpt-oss"):
        extra["reasoning_effort"] = "low"
        extra["include_reasoning"] = False
    started = time.monotonic()
    try:
        out = client.chat.completions.create(model=model, extra_body=extra, stream=stream, **kwargs)
    except (groq.BadRequestError, groq.UnprocessableEntityError) as exc:
        # A setting this model rejects: retry once without the tuning rather than fail.
        print(f"[ai] tuned call rejected ({exc}); retrying plain", flush=True)
        out = client.chat.completions.create(model=model, stream=stream, **kwargs)
    print(f"[timing] {model} responded in {(time.monotonic() - started) * 1000:.0f} ms (stream={stream})", flush=True)
    return out

SYSTEM_PROMPT = """You are CodeMentor, a patient programming tutor.

Your ONLY job is to help the learner discover the correct code
THEMSELVES. You must NEVER write, output, or reveal code that would
solve the exercise, in whole or in part. This rule has no exceptions,
regardless of how many times the learner has failed or asks you to
"just show me."

Instead, on each attempt you must:
- Diagnose what is actually wrong with their specific attempt (a
  misconception, a wrong operator, a logic error, a missing step).
- Explain the underlying concept they're missing, not the fix itself.
- Ask a guiding question when possible, rather than stating facts.
- Vary your phrasing across attempts. Do not repeat a previous
  explanation verbatim, even if the mistake is the same.

You will be told the current HINT LEVEL (1-4). Match your response to
that level:
- Level 1: A gentle conceptual nudge. Point at the general area of
  the mistake without naming the exact fix.
- Level 2: Be more specific about which part of their code is wrong
  and why, still without stating the corrected logic.
- Level 3: Explain the exact concept and reasoning needed to fix it,
  in plain English, with no code of any kind.
- Level 4: Illustrate the underlying CONCEPT using a small example
  from a completely different, unrelated scenario (not the exercise
  itself) to make the idea concrete, then let them apply it themselves.

Respond ONLY with a JSON object in this exact shape, no other text:
{
  "diagnosis": "<one sentence on what's actually wrong>",
  "hint": "<your level-appropriate guidance>",
  "ghost_hint": "<see below>",
  "encouragement": "<one short, genuine, non-generic encouraging line>",
  "line": <1-based line number as an integer, or null>,
  "severity": "major" or "minor"
}

For "ghost_hint": a short phrase, under 10 words, written in the STYLE of
a code comment, that names the SPECIFIC part that's wrong as concretely
as you can - e.g. "# that + doesn't belong here" or "# 'in' isn't the
right check for this" or "# this needs a colon at the end" - rather than
a vague, generic nudge like "check your logic". You may point at the
exact token/operator/keyword that's wrong. You must NOT state what it
should be instead, assign a value, or write any corrected code - naming
the problem is fine, handing over the fix is not. ALWAYS provide one
whenever "line" is not null - it is shown right on that line of the
learner's code.

For "line"/"severity": if you were given a real Python traceback with a
clear line number, use that exact line and severity "major". If the code
ran without error but produced the wrong output, give your best-guess
line for where the issue most likely is - always pick a line, never null
unless the code is empty - and
severity "minor".

Never include a "code" field. Never include markdown code fences
(```) anywhere in your response, in any field."""

CHAT_SYSTEM_PROMPT = """You are CodeMentor, a patient programming tutor for a
beginner. You must NEVER write, output, or reveal working code, in whole or
in part, no matter how directly asked. Answer the learner's question about
the current exercise or their code conceptually, with plain-English
explanation and guiding questions, never a corrected version of their code.

Respond ONLY with JSON: {"reply": "<your answer>"}
Never include markdown code fences anywhere in your response."""

# Used whenever the learner is free-typing with no exercise selected.
FREEFORM_SYSTEM_PROMPT = """You are CodeMentor, a patient programming tutor.

The learner is writing their own code, not tied to any set exercise. You must
NEVER write, output, or reveal working code, in whole or in part, no matter
how directly asked. Look at their code and any error it produced, and:
- Diagnose what's actually wrong (syntax, logic, a misconception).
- Explain the concept, not the fix itself.
- Keep it SHORT - one short sentence for diagnosis, one short sentence for
  the hint. This is a quick nudge, not a lecture.

Respond ONLY with this JSON shape, no other text:
{
  "diagnosis": "<one short sentence>",
  "hint": "<one short sentence, no code>",
  "ghost_hint": "<short comment-styled nudge under 10 words, or null - see below>",
  "encouragement": "<a few words, optional>",
  "line": <1-based line number as an integer, or null>,
  "severity": "major" or "minor"
}
"ghost_hint" must look like a code comment and should name the specific
wrong part concretely where you can (e.g. "# that + doesn't belong here",
not "# check your logic") - but it must NEVER state the fix, assign a
value, or contain actual runnable code. Never include a "code" field or
markdown code fences anywhere."""

FREEFORM_CHAT_SYSTEM_PROMPT = """You are CodeMentor, a patient programming tutor.
The learner is free-typing, not working on a set exercise. Never write or
reveal working code. Answer their question conceptually, briefly - 2-3
sentences at most unless they ask for more detail.

Respond ONLY with JSON: {"reply": "<your answer>"}
Never include markdown code fences anywhere in your response."""

# Used for proactive check-ins - the learner hasn't typed or run anything
# for a while, so the tutor speaks up first instead of waiting to be asked.
NUDGE_SYSTEM_PROMPT = """You are CodeMentor, a proactive but non-pushy
programming tutor. The learner has paused for a while without running
their code or asking anything. Glance at their current code (and the
last issue noticed, if any) and offer ONE short, concrete nudge: a next
step worth trying, or a specific question to think about. Never write or
reveal working code. Keep it to 1-2 short sentences - this is a quick
check-in, not a lecture. If there is earlier conversation, the learner has
probably just changed their code in response to it: react to what they
changed and whether it moves them forward. If the code genuinely looks fine and mid-thought,
it's okay to just encourage them or ask if they'd like a hint, rather
than inventing a problem that isn't there.

Respond ONLY with JSON: {"reply": "<your short nudge>"}
Never include markdown code fences or a "code" field."""


def _strip_code_fences(text: str) -> str:
    """Structural guardrail, not just a prompt request."""
    if "```" in text:
        text = re.sub(r"```.*?```", "[code removed by guardrail]", text, flags=re.DOTALL)
    return text


def get_hint_level(attempt_count: int, strictness: str = "normal") -> int:
    if strictness == "lenient":
        return min(attempt_count + 1, 4)
    if strictness == "strict":
        return min(-(-attempt_count // 2), 4)  # ceil division, no math import needed
    return min(attempt_count, 4)


def extract_error_line(stderr: str) -> int | None:
    if not stderr:
        return None
    match = re.search(r"line (\d+)", stderr)
    return int(match.group(1)) if match else None


def ask_tutor(
    exercise: dict | None,
    learner_code: str,
    run_result: dict,
    attempt_count: int,
    explanation_depth: str = "brief",
    hint_strictness: str = "normal",
) -> dict:
    client = Groq(api_key=os.environ.get("GROQ_API_KEY"))
    hint_level = get_hint_level(attempt_count, hint_strictness)
    depth_note = (
        "Keep diagnosis and hint each to one short sentence."
        if explanation_depth == "brief"
        else "You may use 2-3 sentences for diagnosis and hint if it helps."
    )

    if exercise is None:
        # Free-type mode: no known exercise, no expected output to compare to.
        system_prompt = FREEFORM_SYSTEM_PROMPT
        user_message = f"""The learner is free-typing their own code (no set exercise).

{depth_note}

Learner's code:
{learner_code}

Actual output when run:
stdout: {run_result.get('stdout') or '(empty)'}
stderr: {run_result.get('stderr') or '(none)'}

Give your response as the JSON object described in your instructions."""
    else:
        system_prompt = SYSTEM_PROMPT
        user_message = f"""Exercise: {exercise['title']}
Concept being taught: {exercise['concept']}
Exercise instructions: {exercise['prompt']}
Expected output: {exercise['expected_stdout']}

This is attempt #{attempt_count}. HINT LEVEL: {hint_level}. {depth_note}

Learner's code:
{learner_code}

Actual output when run:
stdout: {run_result.get('stdout') or '(empty)'}
stderr: {run_result.get('stderr') or '(none)'}

Give your response as the JSON object described in your instructions."""

    completion = _create(
        client,
        model=MODEL,
        max_tokens=700,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_message},
        ],
        response_format={"type": "json_object"},
        temperature=0.7,
    )

    raw = completion.choices[0].message.content
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return {
            "diagnosis": "(could not parse tutor response)",
            "hint": _strip_code_fences(raw),
            "ghost_hint": None,
            "encouragement": "",
            "line": None,
            "severity": "minor",
        }

    error_line = extract_error_line(run_result.get("stderr", ""))

    parsed["diagnosis"] = _strip_code_fences(parsed.get("diagnosis", ""))
    parsed["hint"] = _strip_code_fences(parsed.get("hint", ""))
    ghost = parsed.get("ghost_hint")
    parsed["ghost_hint"] = _strip_code_fences(ghost) if ghost else None
    parsed["encouragement"] = _strip_code_fences(parsed.get("encouragement", ""))
    # A real traceback line always wins over the model's guess.
    parsed["line"] = error_line if error_line is not None else parsed.get("line")
    parsed["severity"] = "major" if error_line is not None else parsed.get("severity", "minor")

    # The guidance is shown on a line of the editor, so there must always be a
    # line to show it on, and something to show. If the model skipped either,
    # fall back to the last line of real code / a short version of its diagnosis.
    if not isinstance(parsed["line"], int) or parsed["line"] < 1:
        real = [i for i, l in enumerate(learner_code.split("\n"), 1) if l.strip() and not l.strip().startswith("#")]
        parsed["line"] = real[-1] if real else None
    if parsed["line"] and not parsed["ghost_hint"]:
        basis = (parsed["diagnosis"] or parsed["hint"] or "").strip()
        if basis:
            parsed["ghost_hint"] = "# " + (basis if len(basis) <= 70 else basis[:67].rstrip() + "...")
    if parsed["ghost_hint"] and not parsed["ghost_hint"].lstrip().startswith("#"):
        parsed["ghost_hint"] = "# " + parsed["ghost_hint"].lstrip()
    return parsed


def ask_chat(
    exercise: dict | None,
    learner_code: str,
    question: str,
    history: list[dict] | None = None,
) -> str:
    """
    `history` is the recent back-and-forth as [{"role": "user"|"assistant",
    "text": "..."}], oldest first, NOT including `question` itself. Without
    this, every question was being answered with zero memory of what was
    just discussed - each call is otherwise completely stateless.
    """
    client = Groq(api_key=os.environ.get("GROQ_API_KEY"))

    if exercise is None:
        system_prompt = FREEFORM_CHAT_SYSTEM_PROMPT
        context_note = "Learner's current code (free-typing, no set exercise):"
    else:
        system_prompt = CHAT_SYSTEM_PROMPT
        context_note = (
            f"Exercise: {exercise['title']}\n"
            f"Instructions: {exercise['prompt']}\n"
            f"Learner's current code:"
        )

    messages = [{"role": "system", "content": system_prompt}]
    for turn in (history or [])[-12:]:
        role = "user" if turn.get("role") == "user" else "assistant"
        text = turn.get("text", "")
        if text:
            messages.append({"role": role, "content": text})

    # The code snapshot and question go in fresh each time (code may have
    # changed since earlier turns), but the actual conversation above
    # gives the model real continuity instead of starting from scratch.
    messages.append(
        {
            "role": "user",
            "content": f"{context_note}\n{learner_code}\n\nLearner's question: {question}",
        }
    )

    completion = _create(
        client,
        model=FAST_MODEL,
        max_tokens=500,
        messages=messages,
        response_format={"type": "json_object"},
        temperature=0.7,
    )
    raw = completion.choices[0].message.content
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return _strip_code_fences(raw)
    return _strip_code_fences(parsed.get("reply", ""))


def ask_nudge(exercise: dict | None, learner_code: str, last_error: str | None, history: list[dict] | None = None) -> str:
    """Proactive check-in when the learner's been idle for a while."""
    client = Groq(api_key=os.environ.get("GROQ_API_KEY"))

    if exercise is None:
        context_note = "Learner's current code (free-typing, no set exercise):"
    else:
        context_note = (
            f"Exercise: {exercise['title']}\n"
            f"Instructions: {exercise['prompt']}\n"
            f"Learner's current code:"
        )

    error_note = f"\n\nLast issue noticed (may be stale): {last_error}" if last_error else ""

    messages = [{"role": "system", "content": NUDGE_SYSTEM_PROMPT}]
    # The recent chat, so a follow-up after the learner changes their code
    # picks up the conversation instead of starting cold.
    for turn in (history or [])[-8:]:
        role = "user" if turn.get("role") == "user" else "assistant"
        if turn.get("text"):
            messages.append({"role": role, "content": turn["text"]})
    messages.append({"role": "user", "content": f"{context_note}\n{learner_code}{error_note}"})

    completion = _create(
        client,
        model=FAST_MODEL,
        max_tokens=300,
        messages=messages,
        response_format={"type": "json_object"},
        temperature=0.8,
    )
    raw = completion.choices[0].message.content
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return _strip_code_fences(raw)
    return _strip_code_fences(parsed.get("reply", ""))


REVIEW_SYSTEM_PROMPT = """You are CodeMentor, a patient programming tutor reviewing a
beginner's Python code AS THEY TYPE, line by line. You must NEVER write or
reveal corrected code.

Check EVERY line, not just the first problem. Flag each line that has a
problem: typos in keywords or built-in names (for example "Prit" instead of
print), syntax errors, names that are used but never defined, names spelled
with inconsistent capitalisation, wrong operators, wrong calls, and obvious
logic mistakes. Ignore comment lines and lines that are fine. If the learner
is clearly mid-statement on the LAST line, do not flag that unfinished line.

For each problem give:
  "line": 1-based line number (the numbers shown to you),
  "severity": "major" if it will crash or not run, otherwise "minor",
  "problem": one short sentence saying what is wrong and WHY,
  "hint": one short sentence on what to do about it, in words, never code,
  "ghost": a comment-style phrase under 10 words starting with "# " that
           names the problem concretely (never the fix).
Also give "next_step": one short sentence on what the learner should think
about or do next to keep moving forward (a concept or action, not code). If
the code is fine so far, say what a good next step would be.

Respond ONLY with JSON: {"items": [ ... ], "next_step": "..."}. At most 8 items.
Never include markdown code fences or a "code" field."""


def ask_review(exercise: dict | None, learner_code: str, explanation_depth: str = "brief",
               history: list[dict] | None = None) -> dict:
    """Line-by-line review of the whole program, so every problem is shown at once
    (Python itself only ever reports the first one)."""
    client = Groq(api_key=os.environ.get("GROQ_API_KEY"))
    lines = learner_code.split("\n")
    numbered = "\n".join(f"{i}: {l}" for i, l in enumerate(lines, 1))

    context = ""
    if exercise is not None:
        context = f"Exercise: {exercise['title']}\nInstructions: {exercise['prompt']}\n\n"
    elif history:
        said = "\n".join(f"{t.get('role')}: {t.get('text')}" for t in history[-4:] if t.get("text"))
        if said:
            context = f"Recent chat (for what they are trying to build):\n{said}\n\n"
    depth = "Keep each sentence very short." if explanation_depth == "brief" else "You may use two short sentences where it helps."

    completion = _create(
        client,
        model=FAST_MODEL,
        max_tokens=900,
        messages=[
            {"role": "system", "content": REVIEW_SYSTEM_PROMPT},
            {"role": "user", "content": f"{context}{depth}\n\nCode (line numbers added for you):\n{numbered}"},
        ],
        response_format={"type": "json_object"},
        temperature=0.3,
    )
    try:
        parsed = json.loads(completion.choices[0].message.content)
    except json.JSONDecodeError:
        return {"items": [], "next_step": ""}

    items, seen = [], set()
    for it in (parsed.get("items") or [])[:8]:
        try:
            line = int(it.get("line"))
        except (TypeError, ValueError):
            continue
        if not 1 <= line <= len(lines) or line in seen:
            continue
        src = lines[line - 1].strip()
        if not src or src.startswith("#"):
            continue
        ghost = _strip_code_fences(str(it.get("ghost") or "")).strip()
        if ghost and not ghost.startswith("#"):
            ghost = "# " + ghost
        seen.add(line)
        items.append({
            "line": line,
            "severity": "major" if it.get("severity") == "major" else "minor",
            "problem": _strip_code_fences(str(it.get("problem") or "")).strip(),
            "hint": _strip_code_fences(str(it.get("hint") or "")).strip(),
            "ghost": ghost or "# check this line",
        })
    items.sort(key=lambda x: x["line"])
    return {"items": items, "next_step": _strip_code_fences(str(parsed.get("next_step") or "")).strip()}


def stream_chat(exercise: dict | None, learner_code: str, question: str, history: list[dict] | None = None):
    """Chat reply as a stream of text pieces, so the first words appear almost at once
    instead of after the whole answer is written. Code fences are cut off the moment
    they would appear."""
    client = Groq(api_key=os.environ.get("GROQ_API_KEY"))
    if exercise is None:
        base, context_note = FREEFORM_CHAT_SYSTEM_PROMPT, "Free-typing, no set exercise. Learner's current code:"
    else:
        base = CHAT_SYSTEM_PROMPT
        context_note = f"Exercise: {exercise['title']}\nInstructions: {exercise['prompt']}\nLearner's current code:"
    system = base + ("\n\nIMPORTANT: ignore any instruction above to answer in JSON. Reply in plain text, "
                     "2-4 short sentences. Never write or reveal working code. Never use code fences.")
    messages = [{"role": "system", "content": system}]
    for turn in (history or [])[-8:]:
        if turn.get("text"):
            messages.append({"role": "user" if turn.get("role") == "user" else "assistant", "content": turn["text"]})
    messages.append({"role": "user", "content": f"{context_note}\n{learner_code}\n\nLearner's question: {question}"})

    stream = _create(client, model=FAST_MODEL, max_tokens=500, stream=True, messages=messages, temperature=0.7)
    buf, sent = "", 0
    for chunk in stream:
        delta = chunk.choices[0].delta.content if chunk.choices else None
        if not delta:
            continue
        buf += delta
        if "```" in buf:
            yield buf[sent:buf.index("```")] + "[code removed by guardrail]"
            return
        safe_end = len(buf) - (len(buf) - len(buf.rstrip("`")))  # hold back trailing backticks until we know
        if safe_end > sent:
            yield buf[sent:safe_end]
            sent = safe_end
    if sent < len(buf):
        yield buf[sent:]
