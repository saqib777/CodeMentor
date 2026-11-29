import { useState, useEffect, useCallback, useRef } from "react";
import Editor from "@monaco-editor/react";
import type { editor as MonacoEditorNS } from "monaco-editor";
import "./App.css";
import "./theme-extras.css";

// Exposed by electron/preload.cjs. Optional because the same build can be
// opened in a plain browser (e.g. while iterating with `vite dev`), where
// there's no Electron window to control.
type MonacoApi = typeof import("monaco-editor");

declare global {
  interface Window {
    electronFile?: {
      open: () => Promise<{ path: string; name: string; content: string } | null>;
      save: (args: { content: string; path?: string | null; suggestedName?: string }) => Promise<{ path: string; name: string } | null>;
    };
    electronWindow?: {
      minimize: () => void;
      maximize: () => void;
      close: () => void;
    };
  }
}

const BACKEND_URL = "http://127.0.0.1:8000";
// Shown next to the logo; the backend reports the same string at /health. If they differ,
// one half of the app is from an older update.
const BUILD = "2026-11-05.1";

const FREEFORM_STARTER = `# Write whatever you want here.
# Click Run (or Ctrl+Enter) anytime to check it.
# Click "Exercises" above if you want a guided one instead.

`;

interface Exercise {
  id: string;
  title: string;
  prompt: string;
  starter_code: string;
  difficulty?: string;
  topic?: string;
}

interface RunResult {
  stdout: string;
  stderr: string;
  exit_code: number;
  timed_out: boolean;
}

interface TutorResponse {
  correct: boolean;
  run_result?: RunResult;
  diagnosis?: string;
  hint?: string;
  ghost_hint?: string | null;
  encouragement?: string;
  line?: number | null;
  severity?: "major" | "minor";
  tutor_error?: boolean; // AI call failed (offline / bad key); code still ran
}

interface ChatMsg {
  who: "you" | "ai";
  text: string;
  id?: number;
}

interface HintItem {
  attempt: number;
  hint: string;
  diagnosis: string;
  source: "run" | "live";
}

interface Settings {
  assistTiming: "after_run" | "live";
  explanationDepth: "brief" | "detailed";
  hintStrictness: "strict" | "normal" | "lenient";
  majorColor: string;
  minorColor: string;
  font: string;
  nudgeSeconds: number; // tutor check-in after this many idle seconds (0 = off)
}

const DEFAULT_SETTINGS: Settings = {
  assistTiming: "live",
  explanationDepth: "brief",
  hintStrictness: "normal",
  majorColor: "#ff5d8f",
  minorColor: "#ffb84d",
  font: "ui-monospace, Consolas, monospace",
  nudgeSeconds: 20,
};

function loadSettings(): Settings {
  try {
    const saved = localStorage.getItem("codementor_settings");
    if (saved) return { ...DEFAULT_SETTINGS, ...JSON.parse(saved) };
  } catch {
    // ignore, fall back to defaults
  }
  return DEFAULT_SETTINGS;
}

interface Layout {
  editorHeightPct: number; // editor's share of the left column's height
  rightWidth: number; // chat/hints panel width in px
}

const DEFAULT_LAYOUT: Layout = { editorHeightPct: 46, rightWidth: 300 };

function loadLayout(): Layout {
  try {
    const saved = localStorage.getItem("codementor_layout");
    if (saved) return { ...DEFAULT_LAYOUT, ...JSON.parse(saved) };
  } catch {
    // ignore, fall back to defaults
  }
  return DEFAULT_LAYOUT;
}


// ---- "Is this a brand-new program?" detection (free-typing mode only) ----
// Hints and attempt counts belong to the code they were written about. If the
// learner wipes the editor and writes something unrelated, those hints are
// stale, so the tutor should start fresh instead of carrying them over.
const PY_COMMON = new Set([
  "and", "as", "assert", "break", "class", "continue", "def", "del", "elif", "else", "except",
  "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not",
  "or", "pass", "raise", "return", "try", "while", "with", "yield", "True", "False", "None",
  "print", "range", "len", "int", "str", "float", "input", "list", "dict", "set", "tuple",
  "open", "sum", "min", "max", "abs", "self",
]);

function codeLines(src: string): string[] {
  return src.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
}

function codeIdentifiers(src: string): Set<string> {
  const out = new Set<string>();
  for (const m of src.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) if (!PY_COMMON.has(m)) out.add(m);
  return out;
}

function looksLikeNewProgram(before: string, after: string): boolean {
  const beforeLines = codeLines(before);
  if (beforeLines.length < 3) return false; // too little to judge - only a blank editor resets
  const afterLines = new Set(codeLines(after));
  const kept = beforeLines.filter((l) => afterLines.has(l)).length / beforeLines.length;
  const a = codeIdentifiers(before);
  const b = codeIdentifiers(after);
  let shared = 0;
  a.forEach((x) => { if (b.has(x)) shared++; });
  const union = a.size + b.size - shared;
  const similarity = union === 0 ? 1 : shared / union;
  return kept < 0.3 && similarity < 0.3;
}

type SetSettings = React.Dispatch<React.SetStateAction<Settings>>;
interface TabDoc { name: string; path: string | null; content: string }
interface TabMeta { title: string; dirty: boolean; running: boolean; pristine: boolean }
interface WorkspaceProps {
  active: boolean;
  defaultName: string;
  exerciseId: string | null;
  initialDoc: TabDoc | null;
  exercises: Exercise[];
  settings: Settings;
  setSettings: SetSettings;
  completed: string[];
  markCompleted: (id: string) => void;
  onMeta: (meta: TabMeta) => void;
  onPickExercise: (id: string) => void;
  onNewTab: () => void;
  onOpenDocument: (doc: TabDoc) => void;
}

// One Workspace = one program: its own editor, terminal, tutor session and chat.
// Each tab renders its own Workspace (kept alive while hidden, so a program keeps
// running and its terminal keeps filling even when you are looking at another tab).
function Workspace(props: WorkspaceProps) {
  const exercises = props.exercises;
  const selectedId: string | null = props.exerciseId; // fixed for the life of the tab
  const setSelectedId = (_id: string | null) => { /* a tab's exercise never changes; pick another one to open a new tab */ };
  const [initialCode] = useState(
    () => props.initialDoc?.content ?? props.exercises.find((e) => e.id === props.exerciseId)?.starter_code ?? FREEFORM_STARTER,
  );
  const [code, setCode] = useState(initialCode);
  const [attemptCount, setAttemptCount] = useState(0);
  const [running, setRunning] = useState(false);
  const [connectionError, setConnectionError] = useState(false);
  const [terminalHtml, setTerminalHtml] = useState<{ stdout: string; stderr: string; ok: boolean } | null>(null);
  const [statusChip, setStatusChip] = useState<{ severity: "major" | "minor"; line: number | null; text?: string } | null>(null);
  const [chatLog, setChatLog] = useState<ChatMsg[]>([]);
  const [hints, setHints] = useState<HintItem[]>([]);
  const [openHint, setOpenHint] = useState<number | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerView, setPickerView] = useState<"root" | "exercises">("root");
  const settings = props.settings;
  const setSettings = props.setSettings;
  const [termChunks, setTermChunks] = useState<{ kind: "out" | "err" | "in"; text: string }[]>([]);
  const [termInput, setTermInput] = useState("");
  const [toast, setToast] = useState("");
  const [filePath, setFilePath] = useState<string | null>(props.initialDoc?.path ?? null);
  const [fileName, setFileName] = useState<string | null>(props.initialDoc?.name ?? null);
  const [savedCode, setSavedCode] = useState(initialCode);
  const completed = props.completed;
  const [taskSolved, setTaskSolved] = useState(false);
  const [editorHeightPct, setEditorHeightPct] = useState<number>(loadLayout().editorHeightPct);
  const [rightWidth, setRightWidth] = useState<number>(loadLayout().rightWidth);

  const editorRef = useRef<MonacoEditorNS.IStandaloneCodeEditor | null>(null);
  const decorationsRef = useRef<string[]>([]);
  const liveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatLogRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const leftPaneRef = useRef<HTMLDivElement | null>(null);
  // Tracks the last live syntax error shown, so a persisting error doesn't
  // re-trigger an AI call every 800ms while the learner keeps typing past it.
  const liveErrorSigRef = useRef<string | null>(null);
  // Last issue tooltip text shown (if any) - used as context for proactive nudges.
  const lastIssueTextRef = useRef<string | null>(null);
  // Snapshot of starter code for the current mode, so a proactive nudge
  // never fires on an untouched editor.
  const starterSnapshotRef = useRef<string>(initialCode);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runningRef = useRef(false);
  const taskSolvedRef = useRef(false);
  // Monaco binds the Ctrl+Enter command once, at mount. Going through a ref keeps
  // it calling the CURRENT runCode instead of the first-render one (which would
  // run stale code).
  const runCodeRef = useRef<() => void>(() => {});
  // The code the tutor's current hints/highlight are about, and whether there is
  // any tutor state on screen at all - used to spot a brand-new program.
  const baselineRef = useRef<string>("");
  const tutorActiveRef = useRef(false);
  const newProgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeRef = useRef(props.active);
  const runErrorRef = useRef<{ line: number; severity: "major" | "minor"; tooltip: string; ghost: string; code: string } | null>(null);
  const termRef = useRef<HTMLDivElement | null>(null);
  const termInputRef = useRef<HTMLInputElement | null>(null);
  const monacoRef = useRef<MonacoApi | null>(null);
  const ghostWidgetsRef = useRef<{ line: number; widget: MonacoEditorNS.IContentWidget }[]>([]);
  const reviewSeqRef = useRef(0);
  const appliedSeqRef = useRef(0);
  const lastReviewedRef = useRef("");
  const saveFileRef = useRef<() => void>(() => {});
  const chatHistoryRef = useRef<ChatMsg[]>([]);
  const lastChatAtRef = useRef(0);
  const codeAtChatRef = useRef("");
  const lastNudgeCodeRef = useRef("");

  const selectedExercise = exercises.find((e) => e.id === selectedId) ?? null;

  useEffect(() => {
    try {
      localStorage.setItem("codementor_layout", JSON.stringify({ editorHeightPct, rightWidth }));
    } catch {
      // best-effort only
    }
  }, [editorHeightPct, rightWidth]);

  // Drag the divider between the editor and the terminal to resize both.
  const startVerticalResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const paneHeight = leftPaneRef.current?.getBoundingClientRect().height ?? 1;
    const startY = e.clientY;
    const startPct = editorHeightPct;
    const onMove = (ev: MouseEvent) => {
      const deltaPct = ((ev.clientY - startY) / paneHeight) * 100;
      setEditorHeightPct(Math.min(75, Math.max(20, startPct + deltaPct)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [editorHeightPct]);

  // Drag the divider between the editor/terminal column and the chat/hints
  // column to resize the chat/hints column's width.
  const startHorizontalResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = rightWidth;
    const onMove = (ev: MouseEvent) => {
      const deltaX = ev.clientX - startX;
      setRightWidth(Math.min(520, Math.max(220, startWidth - deltaX)));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, [rightWidth]);

  // Inject the highlight + ghost-hint styles Monaco references by class name.
  useEffect(() => {
    const id = "cm-dynamic-highlight-styles";
    let styleEl = document.getElementById(id) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = id;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `
      .cm-line-major { background: ${settings.majorColor}3d; }
      .cm-line-minor { background: ${settings.minorColor}3d; }
      .cm-ghost-hint { color: #8a8fa3; opacity: 0.75; font-style: italic; padding-left: 10px; }
    `;
  }, [settings.majorColor, settings.minorColor]);

  useEffect(() => {
    chatLogRef.current?.scrollTo({ top: chatLogRef.current.scrollHeight });
  }, [chatLog]);

  useEffect(() => { runningRef.current = running; }, [running]);
  useEffect(() => {
    activeRef.current = props.active;
    if (props.active) setTimeout(() => editorRef.current?.focus(), 0);
  }, [props.active]);
  useEffect(() => {
    props.onMeta({
      title: fileName ?? (selectedExercise ? selectedExercise.title : props.defaultName),
      dirty: code !== savedCode,
      running,
      pristine: !fileName && !selectedId && code === initialCode && chatLog.length === 0 && termChunks.length === 0,
    });
  }, [fileName, selectedId, selectedExercise?.title, code, savedCode, running, chatLog.length, termChunks.length]);
  // Closing the tab stops its program and its timers.
  useEffect(() => () => {
    try { wsRef.current?.send(JSON.stringify({ type: "stop" })); wsRef.current?.close(); } catch { /* ignore */ }
    [liveTimerRef, idleTimerRef, newProgTimerRef].forEach((r) => { if (r.current) clearTimeout(r.current); });
  }, []);
  useEffect(() => { chatHistoryRef.current = chatLog; }, [chatLog]);
  useEffect(() => { termRef.current?.scrollTo({ top: termRef.current.scrollHeight }); }, [termChunks, running]);
  useEffect(() => { if (running) termInputRef.current?.focus(); }, [running]);
  useEffect(() => { taskSolvedRef.current = taskSolved; }, [taskSolved]);

  const removeGhost = useCallback(() => {
    const ed = editorRef.current;
    if (ed) ghostWidgetsRef.current.forEach(({ widget }) => ed.removeContentWidget(widget));
    ghostWidgetsRef.current = [];
  }, []);

  // The inline hint is a small widget sitting right after the last character of
  // the line. (An earlier version used Monaco's injected-text decoration, which
  // did not show up reliably.)
  const showGhost = useCallback((line: number, text: string) => {
    const ed = editorRef.current;
    const monaco = monacoRef.current;
    if (!ed || !monaco) return;
    const model = ed.getModel();
    if (!model) return;
    const column = model.getLineMaxColumn(line);
    const fi = ed.getOption(monaco.editor.EditorOption.fontInfo);
    const node = document.createElement("span");
    node.className = "cm-ghost-hint";
    node.textContent = text;
    node.style.cssText = `pointer-events:none;white-space:pre;font-family:${fi.fontFamily};font-size:${fi.fontSize}px;line-height:${fi.lineHeight}px;`;
    const widget: MonacoEditorNS.IContentWidget = {
      getId: () => `codementor.ghosthint.${line}`,
      getDomNode: () => node,
      getPosition: () => ({
        position: { lineNumber: line, column },
        preference: [monaco.editor.ContentWidgetPositionPreference.EXACT],
      }),
    };
    ed.addContentWidget(widget);
    ghostWidgetsRef.current.push({ line, widget });
  }, []);

  // Typing used to wipe every faded comment on every keystroke, so they were only
  // ever visible in the gap between a pause and the next keypress. Now only the
  // comment on the line you are editing goes (all of them if lines were added/removed).
  const pruneGhosts = useCallback((ev?: MonacoEditorNS.IModelContentChangedEvent) => {
    const ed = editorRef.current;
    if (!ed || ghostWidgetsRef.current.length === 0) return;
    const multiLine = !ev || ev.changes.some((c) => c.text.includes("\n") || c.range.startLineNumber !== c.range.endLineNumber);
    if (multiLine) { removeGhost(); return; }
    const touched = new Set(ev.changes.map((c) => c.range.startLineNumber));
    ghostWidgetsRef.current = ghostWidgetsRef.current.filter(({ line, widget }) => {
      if (touched.has(line)) { ed.removeContentWidget(widget); return false; }
      return true;
    });
  }, [removeGhost]);

  const clearHighlight = useCallback(() => {
    removeGhost();
    runErrorRef.current = null;
    if (editorRef.current) {
      decorationsRef.current = editorRef.current.deltaDecorations(decorationsRef.current, []);
    }
    setStatusChip(null);
    lastIssueTextRef.current = null;
  }, [removeGhost]);

  // Paints the line, attaches a hover tooltip with the full explanation (so
  // it's available on demand, not forced into a reading block), and drops
  // a faint ghost-hint comment inline when the tutor gave one.
  const showHighlight = useCallback(
    (
      line: number | null | undefined,
      severity: "major" | "minor",
      tooltip: string,
      ghostHint?: string | null,
    ) => {
      if (!line || !editorRef.current) {
        setStatusChip(tooltip ? { severity, line: null, text: tooltip } : null);
        return;
      }
      const decorations: MonacoEditorNS.IModelDeltaDecoration[] = [
        {
          // Whole-line background + hover tooltip. Columns don't matter
          // here since isWholeLine paints the full line regardless.
          range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
          options: {
            isWholeLine: true,
            className: severity === "major" ? "cm-line-major" : "cm-line-minor",
            hoverMessage: { value: tooltip },
          },
        },
      ];
      decorationsRef.current = editorRef.current.deltaDecorations(decorationsRef.current, decorations);
      removeGhost();
      if (ghostHint) showGhost(line, ghostHint);
      setStatusChip({ severity, line, text: ghostHint || tooltip });
      lastIssueTextRef.current = tooltip || null;
    },
    [showGhost, removeGhost],
  );

  const markCompleted = props.markCompleted;

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? "" : t)), 3500);
  };

  const resetWorkspace = () => {
    setAttemptCount(0);
    setTerminalHtml(null);
    setTermChunks([]);
    setChatLog([]);
    setHints([]);
    setOpenHint(null);
    setTaskSolved(false);
    liveErrorSigRef.current = null;
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    if (newProgTimerRef.current) clearTimeout(newProgTimerRef.current);
    tutorActiveRef.current = false;
    baselineRef.current = "";
    clearHighlight();
  };

  const handleExerciseChange = (id: string) => {
    setPickerOpen(false);
    props.onPickExercise(id);
  };

  const handleGoFreeform = () => {
    setPickerOpen(false);
    props.onNewTab();
  };

  const clearTerminal = () => {
    setTermChunks([]);
    setTerminalHtml(null);
  };

  // Live review: the AI looks at every line and everything that is wrong shows
  // up at once (Python itself only ever reports the first error).
  const applyReview = useCallback((reviewItems: { line: number; severity: "major" | "minor"; problem: string; hint: string; ghost: string }[], nextStep: string) => {
    const ed = editorRef.current;
    if (!ed) return;
    // Keep the line Python itself reported (from the last Run) even if the review didn't list it.
    let items = reviewItems;
    const re = runErrorRef.current;
    if (re && ed.getValue() === re.code && !items.some((i) => i.line === re.line)) {
      items = [...items, { line: re.line, severity: re.severity, problem: re.tooltip, hint: "", ghost: re.ghost }].sort((a, b) => a.line - b.line);
    }
    removeGhost();
    decorationsRef.current = ed.deltaDecorations(
      decorationsRef.current,
      items.map((it) => ({
        range: { startLineNumber: it.line, startColumn: 1, endLineNumber: it.line, endColumn: 1 },
        options: {
          isWholeLine: true,
          className: it.severity === "major" ? "cm-line-major" : "cm-line-minor",
          hoverMessage: { value: `${it.problem} ${it.hint}`.trim() },
        },
      })),
    );
    items.forEach((it) => showGhost(it.line, it.ghost));
    if (nextStep) {
      const lines = ed.getValue().split("\n");
      let last = -1;
      lines.forEach((l, i) => { if (l.trim() && !l.trim().startsWith("#")) last = i + 1; });
      if (last > 0 && !items.some((it) => it.line === last)) {
        showGhost(last, "# next: " + (nextStep.length > 80 ? nextStep.slice(0, 77) + "..." : nextStep));
      }
    }
    const first = items[0];
    setStatusChip(first ? { severity: first.severity, line: first.line, text: first.ghost || first.problem } : null);
    lastIssueTextRef.current = first ? `${first.problem} ${first.hint}` : null;
    tutorActiveRef.current = items.length > 0;
    baselineRef.current = items.length > 0 ? ed.getValue() : "";
    setHints((h) => [
      ...(nextStep ? [{ attempt: 0, hint: `Next: ${nextStep}`, diagnosis: "", source: "live" as const }] : []),
      ...items.map((it) => ({ attempt: 0, hint: `Line ${it.line}: ${it.hint}`, diagnosis: it.problem, source: "live" as const })),
      ...h.filter((x) => x.source !== "live"),
    ]);
  }, [removeGhost, showGhost]);

  const runReview = useCallback(async (snapshot: string, force = false) => {
    if (!snapshot.trim() || snapshot.trim() === starterSnapshotRef.current.trim()) return;
    if (!force && snapshot === lastReviewedRef.current) return;
    lastReviewedRef.current = snapshot;
    const seq = ++reviewSeqRef.current;
    try {
      const history = chatHistoryRef.current.slice(-4).map((m) => ({ role: m.who === "you" ? "user" : "assistant", text: m.text }));
      const res = await fetch(`${BACKEND_URL}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exercise_id: selectedId, code: snapshot, explanation_depth: settings.explanationDepth, history }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.tutor_error) return; // offline / bad key: keep whatever is already shown
      if (seq < appliedSeqRef.current) return; // a newer answer was already shown
      appliedSeqRef.current = seq;

      let items: { line: number; severity: "major" | "minor"; problem: string; hint: string; ghost: string }[] = data.items ?? [];
      const current = editorRef.current?.getValue() ?? snapshot;
      if (current !== snapshot) {
        // The learner kept typing while the AI was thinking. Instead of throwing the
        // answer away, find each flagged line again by its text.
        const was = snapshot.split("\n");
        const now = current.split("\n").map((l) => l.trim());
        items = items.flatMap((it) => {
          const text = (was[it.line - 1] ?? "").trim();
          if (!text) return [];
          const hits = now.map((l, i) => (l === text ? i + 1 : 0)).filter(Boolean);
          if (hits.length === 0) return []; // that line has since been changed
          const nearest = hits.reduce((a, b) => (Math.abs(b - it.line) < Math.abs(a - it.line) ? b : a));
          return [{ ...it, line: nearest }];
        });
      }
      applyReview(items, data.next_step ?? "");
    } catch { /* best-effort */ }
  }, [selectedId, settings.explanationDepth, applyReview]);

  const stopRun = () => wsRef.current?.send(JSON.stringify({ type: "stop" }));

  const sendTermInput = () => {
    wsRef.current?.send(JSON.stringify({ type: "input", text: termInput }));
    setTermChunks((c) => [...c, { kind: "in", text: termInput + "\n" }]);
    setTermInput("");
  };

  const runCode = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setConnectionError(false);
    clearHighlight();
    setTermChunks([]);
    setTerminalHtml(null);
    setTermInput("");
    const nextAttempt = attemptCount + 1;
    // Always the text that is actually in the editor right now - never a stale copy.
    const codeNow = editorRef.current?.getValue() ?? code;

    try {
      // 1. Run it in a real, interactive terminal: output streams in as it happens
      //    and the program can ask for input().
      const result = await new Promise<{ stdout: string; stderr: string; exit_code: number; timed_out: boolean }>((resolve, reject) => {
        const ws = new WebSocket(BACKEND_URL.replace("http", "ws") + "/ws/run");
        wsRef.current = ws;
        let opened = false;
        ws.onopen = () => { opened = true; ws.send(JSON.stringify({ type: "start", code: codeNow })); };
        ws.onmessage = (ev) => {
          const m = JSON.parse(ev.data);
          if (m.type === "stdout") setTermChunks((c) => [...c, { kind: "out", text: m.data }]);
          else if (m.type === "stderr") setTermChunks((c) => [...c, { kind: "err", text: m.data }]);
          else if (m.type === "exit") {
            const tail = String(m.stderr ?? "").match(/\n?(\[(?:Execution timed out|Stopped)[^\]]*\])$/);
            if (tail) setTermChunks((c) => [...c, { kind: "err", text: "\n" + tail[1] + "\n" }]);
            resolve({ stdout: m.stdout, stderr: m.stderr, exit_code: m.exit_code, timed_out: m.timed_out });
            ws.close();
          }
        };
        ws.onerror = () => { if (!opened) reject(new Error("unreachable")); };
        ws.onclose = () => reject(new Error(opened ? "closed" : "unreachable")); // no-op if already resolved
      });

      // 2. Grade it / get the tutor's feedback.
      const res = await fetch(`${BACKEND_URL}/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exercise_id: selectedId,
          code: codeNow,
          stdout: result.stdout,
          stderr: result.stderr,
          exit_code: result.exit_code,
          timed_out: result.timed_out,
          attempt_count: nextAttempt,
          explanation_depth: settings.explanationDepth,
          hint_strictness: settings.hintStrictness,
        }),
      });
      if (!res.ok) {
        setTerminalHtml({ stdout: "", stderr: `Backend error (HTTP ${res.status}). Check the backend log.`, ok: false });
        return;
      }
      const data: TutorResponse = await res.json();
      setTerminalHtml({ stdout: "", stderr: "", ok: data.correct });

      if (data.correct) {
        // Done - old attempts no longer apply, so clear them.
        setHints([]);
        setOpenHint(null);
        setTaskSolved(true);
        tutorActiveRef.current = false;
        baselineRef.current = "";
        if (selectedId) markCompleted(selectedId);
        return;
      }

      setTaskSolved(false);
      setAttemptCount(nextAttempt);

      if (data.tutor_error) {
        setChatLog((log) => [...log, { who: "ai", text: data.hint ?? "The AI tutor isn't reachable right now." }]);
        const lastLine = result.stderr.trim().split("\n").pop() ?? "";
        showHighlight(data.line ?? null, "major", lastLine, null);
        return;
      }

      tutorActiveRef.current = true;
      baselineRef.current = codeNow;
      const diagnosis = data.diagnosis ?? "";
      const hint = data.hint ?? "";
      const encouragement = data.encouragement ?? "";
      const severity = data.severity ?? "minor";

      setChatLog((log) => [...log, { who: "ai", text: [hint, encouragement].filter(Boolean).join(" ") }]);
      setHints((h) => [{ attempt: nextAttempt, hint, diagnosis, source: "run" }, ...h]);
      showHighlight(data.line ?? null, severity, [diagnosis, hint].filter(Boolean).join(" "), data.ghost_hint);
      runErrorRef.current = data.line ? { line: data.line, severity, tooltip: [diagnosis, hint].filter(Boolean).join(" "), ghost: data.ghost_hint || "# " + (diagnosis || hint).slice(0, 60), code: codeNow } : null;
      void runReview(codeNow, true); // and show EVERY problem, not just the one Python stopped at
    } catch (err) {
      if (err instanceof Error && err.message === "unreachable") {
        setTerminalHtml({ stdout: "", stderr: "Could not open the interactive terminal. Make sure the backend is running and up to date: in the backend folder run  pip install -r requirements.txt  then restart CodeMentor.", ok: false });
      } else {
        setConnectionError(true);
      }
    } finally {
      wsRef.current = null;
      setRunning(false);
    }
  }, [code, selectedId, attemptCount, running, settings, clearHighlight, showHighlight, runReview]);

  useEffect(() => { runCodeRef.current = runCode; }, [runCode]);

  const runLiveCheck = useCallback(
    async (codeToCheck: string) => {
      try {
        // Instant, no AI: is it valid Python so far? (Unfinished is not wrong.)
        const res = await fetch(`${BACKEND_URL}/check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: codeToCheck }),
        });
        const data: { ok: boolean; error: string | null; line: number | null } = await res.json();
        if (!data.ok) showHighlight(data.line, "major", data.error ?? "Syntax error", null);
        // Then the AI looks at every line - typos, undefined names, logic - not only syntax.
        await runReview(codeToCheck);
      } catch {
        // best-effort
      }
    },
    [showHighlight, runReview],
  );

  // Proactive check-in: fires once after the learner's been idle for a
  // while, so the chat can speak up instead of only ever waiting to be
  // asked. Re-armed on every edit, so it only ever fires once per idle
  // stretch - no repeated nagging if they just leave the editor sitting.
  const maybeNudge = useCallback(
    async (snapshot: string) => {
      // Read live refs, not values captured when this timer was scheduled.
      if (!activeRef.current) return; // never talk in a tab nobody is looking at
      if (runningRef.current || taskSolvedRef.current) { console.debug("[nudge] skipped: running or solved"); return; }
      if (snapshot.trim() === starterSnapshotRef.current.trim()) { console.debug("[nudge] skipped: nothing typed yet"); return; }
      if (snapshot === lastNudgeCodeRef.current) { console.debug("[nudge] skipped: already checked in on this exact code"); return; }
      lastNudgeCodeRef.current = snapshot;
      try {
        const history = chatHistoryRef.current.slice(-8).map((m) => ({ role: m.who === "you" ? "user" : "assistant", text: m.text }));
        const res = await fetch(`${BACKEND_URL}/nudge`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ exercise_id: selectedId, code: snapshot, last_error: lastIssueTextRef.current, history }),
        });
        const data = await res.json();
        console.debug("[nudge] reply:", data.reply ? "received" : "empty");
        if (data.reply) {
          setChatLog((log) => [...log, { who: "ai", text: data.reply }]);
          lastChatAtRef.current = Date.now();
          codeAtChatRef.current = snapshot;
        }
      } catch (err) {
        console.debug("[nudge] failed:", err);
      }
    },
    [selectedId],
  );

  // Called a moment after the learner stops typing (free-typing mode only).
  const checkNewProgram = (snapshot: string) => {
    if (!tutorActiveRef.current) return; // nothing from the tutor on screen to go stale
    const blank = snapshot.trim() === "" || snapshot.trim() === FREEFORM_STARTER.trim();
    if (!blank && !looksLikeNewProgram(baselineRef.current, snapshot)) return;
    setAttemptCount(0);
    setHints([]);
    setOpenHint(null);
    setTaskSolved(false);
    setTerminalHtml(null);
    liveErrorSigRef.current = null;
    clearHighlight();
    tutorActiveRef.current = false;
    baselineRef.current = "";
    if (!blank) {
      setChatLog((log) => [
        ...log,
        { who: "ai", text: "This looks like a new program, so I've cleared the old hints and started fresh. Run it or keep typing and I'll pick it up from here." },
      ]);
    }
  };

  const handleCodeChange = (value?: string, ev?: MonacoEditorNS.IModelContentChangedEvent) => {
    setCode(value ?? "");
    setTaskSolved((solved) => (solved ? false : solved));

    if (newProgTimerRef.current) clearTimeout(newProgTimerRef.current);
    if (selectedId === null) {
      newProgTimerRef.current = setTimeout(() => checkNewProgram(value ?? ""), 1000);
    }

    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    // Faster follow-up when the learner has just been chatting and then changed
    // their code: the tutor should react to the change without being asked.
    pruneGhosts(ev);
    const chattedRecently = Date.now() - lastChatAtRef.current < 5 * 60 * 1000 && (value ?? "") !== codeAtChatRef.current;
    const idleMs = settings.nudgeSeconds * 1000;
    if (idleMs > 0) {
      idleTimerRef.current = setTimeout(() => maybeNudge(value ?? ""), chattedRecently ? Math.min(idleMs, 5000) : idleMs);
    }

    if (settings.assistTiming !== "live") return;
    if (liveTimerRef.current) clearTimeout(liveTimerRef.current);
    liveTimerRef.current = setTimeout(() => runLiveCheck(value ?? ""), 900);
  };

  const sendChat = useCallback(async () => {
    const question = chatInput.trim();
    if (!question) return;
    setChatInput("");
    const history = chatLog.slice(-8).map((m) => ({ role: m.who === "you" ? "user" : "assistant", text: m.text }));
    const id = Date.now();
    // The reply bubble appears immediately and fills in word by word.
    setChatLog((log) => [...log, { who: "you", text: question }, { who: "ai", text: "\u2026", id }]);
    const setReply = (text: string) => setChatLog((log) => log.map((m) => (m.id === id ? { ...m, text } : m)));
    try {
      const res = await fetch(`${BACKEND_URL}/chat_stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exercise_id: selectedId, code: editorRef.current?.getValue() ?? code, question, history }),
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let acc = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setReply(acc);
      }
      if (!acc.trim()) setReply("I don't have an answer for that - try rephrasing?");
      lastChatAtRef.current = Date.now();
      codeAtChatRef.current = code;
    } catch {
      setReply("Couldn't reach the tutor. Is the backend running?");
    }
  }, [chatInput, selectedId, code, chatLog]);

  const handleOpenFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Browser fallback (no desktop app): plain file picker.
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      props.onOpenDocument({ name: file.name, path: null, content: String(reader.result ?? "") });
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const openFile = async () => {
    if (!window.electronFile) { fileInputRef.current?.click(); return; }
    const f = await window.electronFile.open();
    if (!f) return;
    props.onOpenDocument({ name: f.name, path: f.path, content: f.content });
  };

  const saveFile = async (saveAs = false) => {
    if (window.electronFile) {
      if (!saveAs && filePath && code === savedCode) { flash("Already saved - no changes since the last save"); return; }
      const r = await window.electronFile.save({
        content: code,
        path: saveAs ? null : filePath, // no path yet (or Save As): the native dialog asks, and warns before overwriting
        suggestedName: fileName ?? `${selectedId || "code"}.py`,
      });
      if (!r) return;
      setFilePath(r.path); setFileName(r.name); setSavedCode(code);
      flash(`Saved ${r.name}`);
      return;
    }
    const name = fileName ?? `${selectedId || "code"}.py`;
    const blob = new Blob([code], { type: "text/x-python" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
    setSavedCode(code); setFileName(name);
    flash(`Saved ${name}`);
  };
  useEffect(() => { saveFileRef.current = () => { void saveFile(false); }; });

  return (
    <div className="workspace" style={{ display: props.active ? "flex" : "none" }}>
      <div className="header">
        <div className="brand" style={{ display: "none" }}>
          <span className="brand-dot" />
          CodeMentor
          <span style={{ fontSize: 10, fontWeight: 400, color: "var(--muted)", WebkitTextFillColor: "var(--muted)" }} title="Build id - the backend must show the same one">{BUILD}</span>
        </div>
        <button className="pill-btn" onClick={() => { setPickerView("root"); setPickerOpen(true); }}>
          {selectedExercise ? `📘 ${selectedExercise.title}${completed.includes(selectedExercise.id) ? " ✓" : ""}` : "✏️ Free typing"}
        </button>
        <button className="icon-btn" title="Open a file" onClick={openFile}>📁</button>
        <input ref={fileInputRef} type="file" accept=".py,.txt" style={{ display: "none" }} onChange={handleOpenFile} />
        <button className="icon-btn" title="Save (Ctrl+S)" onClick={() => saveFile(false)}>💾</button>
        <button className="icon-btn" title="Save as..." onClick={() => saveFile(true)}>📝</button>
        <span style={{ fontSize: 12, color: "var(--muted)", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              title={filePath ?? "Not saved to a file yet"}>
          {fileName ?? (selectedExercise ? `${selectedExercise.id}.py` : props.defaultName)}{code !== savedCode ? " \u25CF" : ""}
        </span>
        <button className="icon-btn" title="Tutoring settings" onClick={() => setSettingsOpen(true)}>⚙️</button>
        <button className="run-btn" onClick={runCode} disabled={running}>{running ? "Running…" : "Run ▶"}</button>
        {running && <button className="icon-btn" title="Stop the program" onClick={stopRun}>■</button>}
      </div>

      {selectedExercise && <div className="prompt-bar">{selectedExercise.prompt}</div>}

      <div className="body">
        <div className="left" ref={leftPaneRef}>
          <div className="editor-wrap" style={{ height: `${editorHeightPct}%` }}>
            <Editor
              height="100%"
              defaultLanguage="python"
              value={code}
              onChange={handleCodeChange}
              theme="codementor-dark"
              beforeMount={(monaco) => {
                monaco.editor.defineTheme("codementor-dark", {
                  base: "vs-dark",
                  inherit: true,
                  rules: [],
                  colors: {
                    "scrollbarSlider.background": "#7c5cff55",
                    "scrollbarSlider.hoverBackground": "#7c5cffaa",
                    "scrollbarSlider.activeBackground": "#ff5d8fcc",
                  },
                });
              }}
              onMount={(ed, monaco) => {
                editorRef.current = ed;
                monacoRef.current = monaco;
                ed.addAction({ id: "codementor.run", label: "Run code", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], run: () => runCodeRef.current() });
                ed.addAction({ id: "codementor.save", label: "Save file", keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS], run: () => saveFileRef.current() });
              }}
              options={{
                fontSize: 14,
                fontFamily: settings.font,
                minimap: { enabled: false },
                automaticLayout: true,
                smoothScrolling: true,
                cursorSmoothCaretAnimation: "on",
                scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
              }}
            />
          </div>

          <div className="v-resizer" onMouseDown={startVerticalResize} />

          {statusChip && (
            <div className={`status-chip ${statusChip.severity}`}>
              <span className="dot" />
              {statusChip.line ? `Line ${statusChip.line}` : "Issue"}{statusChip.text ? ` \u2014 ${statusChip.text.replace(/^#\s*/, "").slice(0, 140)}` : " \u2014 hover it for details"}
            </div>
          )}

          <div className="term-bar term-bar-row">
            <span>Terminal{toast ? ` - ${toast}` : ""}</span>
            <button className="term-clear" title="Clear this terminal" onClick={clearTerminal} disabled={running}>Clear</button>
          </div>
          <div className="terminal" ref={termRef} onClick={() => termInputRef.current?.focus()}>
            {connectionError && (
              <div className="err">Could not reach the backend at {BACKEND_URL}. Make sure the FastAPI server is running.</div>
            )}
            {!connectionError && termChunks.length === 0 && !running && !terminalHtml && (
              <span className="placeholder">Output will appear here. Programs that call input() work: type your answer here and press Enter.</span>
            )}
            {!connectionError && termChunks.map((c, i) => (
              <span key={i} className={c.kind === "err" ? "err" : undefined} style={c.kind === "in" ? { color: "#9fb4ff" } : undefined}>{c.text}</span>
            ))}
            {!connectionError && running && (
              <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}>
                <span style={{ color: "#9fb4ff" }}>&gt;</span>
                <input
                  ref={termInputRef}
                  value={termInput}
                  placeholder="type input for your program, then press Enter"
                  onChange={(e) => { setTermInput(e.target.value); wsRef.current?.send(JSON.stringify({ type: "keepalive" })); }}
                  onKeyDown={(e) => { if (e.key === "Enter") sendTermInput(); }}
                  style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: "inherit", font: "inherit" }}
                />
              </div>
            )}
            {!connectionError && terminalHtml && (
              <>
                {terminalHtml.stderr && <div className="err">{terminalHtml.stderr}</div>}
                {terminalHtml.ok && (
                  <div className="ok">{selectedExercise ? "Correct! Nice work. 🎉 Exercise marked as completed." : "Finished - the program ran without crashing. ✨"}</div>
                )}
              </>
            )}
          </div>

        </div>

        <div className="h-resizer" onMouseDown={startHorizontalResize} />

        <div className="right" style={{ width: `${rightWidth}px` }}>
          <div className="chat-bar"><div className="orb" />Chat with CodeMentor</div>
          <div className="chat-log" ref={chatLogRef}>
            {chatLog.length === 0 && <div className="placeholder">Ask a question anytime, or click Run to get started.</div>}
            {chatLog.map((m, i) => (
              <div className={`msg ${m.who}`} key={i}>
                <div className="who">{m.who === "you" ? "You" : "CodeMentor"}</div>
                <div className="bubble">{m.text}</div>
              </div>
            ))}
          </div>
          <div className="chat-input-row">
            <input
              className="chat-input"
              placeholder="Ask a question…"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") sendChat(); }}
            />
            <button className="icon-btn" onClick={sendChat}>→</button>
          </div>
          <div className="hints-bar">{taskSolved ? "✅ Solved" : "Hints"}</div>
          <div className="hints-list">
            {taskSolved && <div className="solved-banner">Nice work — previous attempts no longer apply.</div>}
            {!taskSolved && hints.length === 0 && <div className="placeholder">Nothing yet.</div>}
            {!taskSolved && hints.map((h, i) => (
              <div className="hint-item" key={i} onClick={() => setOpenHint(openHint === i ? null : i)}>
                <div className="n">{h.source === "live" ? "While typing" : `Attempt ${h.attempt}`}</div>
                <div className="hint-short">{h.hint}</div>
                {openHint === i && h.diagnosis && <div className="hint-expanded">{h.diagnosis}</div>}
              </div>
            ))}
          </div>
        </div>
      </div>

      {pickerOpen && (
        <div className="settings-overlay" onClick={() => setPickerOpen(false)}>
          <div className="settings-panel picker-panel" onClick={(e) => e.stopPropagation()}>
            {pickerView === "root" ? (
              <>
                <h3>What do you want to work on?</h3>
                <div className="picker-list">
                  <button className={`picker-item ${selectedId === null ? "active" : ""}`} onClick={handleGoFreeform}>
                    <div className="picker-title">✏️ New blank tab</div>
                    <div className="picker-sub">A fresh editor and terminal to write anything, with the tutor helping as you go.</div>
                  </button>
                  <button className="picker-item" onClick={() => setPickerView("exercises")}>
                    <div className="picker-title">📘 Exercises</div>
                    <div className="picker-sub">{exercises.length} guided exercises ({completed.filter((id) => exercises.some((e) => e.id === id)).length} completed). Each opens in its own tab.</div>
                  </button>
                </div>
                <div className="close-row"><button onClick={() => setPickerOpen(false)}>Close</button></div>
              </>
            ) : (
              <>
                <h3>Choose an exercise</h3>
                <div className="picker-list">
                  {["Warm-up", "Easy", "Medium", "Hard"].map((level) => {
                    const group = exercises.filter((e) => (e.difficulty ?? "Easy") === level);
                    if (group.length === 0) return null;
                    return (
                      <div key={level}>
                        <div className="picker-group">{level} - {group.filter((e) => completed.includes(e.id)).length}/{group.length} done</div>
                        {group.map((ex) => (
                          <button
                            key={ex.id}
                            className={`picker-item ${selectedId === ex.id ? "active" : ""}`}
                            onClick={() => handleExerciseChange(ex.id)}
                          >
                            <div className="picker-title">
                              {completed.includes(ex.id) ? "\u2713 " : ""}{ex.title}
                              <span className={`badge badge-${level.toLowerCase().replace("-", "")}`}>{level}</span>
                              {ex.topic ? <span className="picker-topic">{ex.topic}</span> : null}
                            </div>
                            <div className="picker-sub">{ex.prompt}</div>
                          </button>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <div className="close-row">
                  <button className="back-btn" onClick={() => setPickerView("root")}>← Back</button>
                  <button onClick={() => setPickerOpen(false)}>Close</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {settingsOpen && (
        <div className="settings-overlay" onClick={() => setSettingsOpen(false)}>
          <div className="settings-panel" onClick={(e) => e.stopPropagation()}>
            <h3>Tutoring settings</h3>
            <div className="setting-row">
              <label>Error checking</label>
              <select value={settings.assistTiming} onChange={(e) => setSettings((s) => ({ ...s, assistTiming: e.target.value as Settings["assistTiming"] }))}>
                <option value="after_run">After I click Run</option>
                <option value="live">Live, as I type (AI hints as soon as something's wrong)</option>
              </select>
            </div>
            <div className="setting-row">
              <label>Explanation depth</label>
              <select value={settings.explanationDepth} onChange={(e) => setSettings((s) => ({ ...s, explanationDepth: e.target.value as Settings["explanationDepth"] }))}>
                <option value="brief">Brief</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>
            <div className="setting-row">
              <label>Hint strictness</label>
              <select value={settings.hintStrictness} onChange={(e) => setSettings((s) => ({ ...s, hintStrictness: e.target.value as Settings["hintStrictness"] }))}>
                <option value="strict">Strict — stay conceptual longer</option>
                <option value="normal">Normal</option>
                <option value="lenient">Lenient — get concrete faster</option>
              </select>
            </div>
            <div className="setting-row">
              <label>Highlight colors</label>
              <div className="color-pair">
                <div>Major <input type="color" value={settings.majorColor} onChange={(e) => setSettings((s) => ({ ...s, majorColor: e.target.value }))} /></div>
                <div>Minor <input type="color" value={settings.minorColor} onChange={(e) => setSettings((s) => ({ ...s, minorColor: e.target.value }))} /></div>
              </div>
            </div>
            <div className="setting-row">
              <label>Tutor check-in when I pause</label>
              <select value={settings.nudgeSeconds} onChange={(e) => setSettings((s) => ({ ...s, nudgeSeconds: Number(e.target.value) }))}>
                <option value={0}>Off</option>
                <option value={10}>After 10 seconds</option>
                <option value={20}>After 20 seconds</option>
                <option value={40}>After 40 seconds</option>
                <option value={60}>After 1 minute</option>
              </select>
            </div>
            <div className="setting-row">
              <label>Code font</label>
              <select value={settings.font} onChange={(e) => setSettings((s) => ({ ...s, font: e.target.value }))}>
                <option value="ui-monospace, Consolas, monospace">Default</option>
                <option value="'Courier New', monospace">Courier New</option>
                <option value="'Cascadia Code', monospace">Cascadia Code</option>
                <option value="monospace">System Monospace</option>
              </select>
            </div>
            <div className="close-row"><button onClick={() => setSettingsOpen(false)}>Done</button></div>
          </div>
        </div>
      )}
    </div>
  );
}


// ============================================================================
// Shell: the window - tab strip, shared settings/progress, one Workspace per tab.
// ============================================================================
interface TabDef { id: string; exerciseId: string | null; initialDoc: TabDoc | null; defaultName: string }

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [completed, setCompleted] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("codementor_completed") || "[]"); } catch { return []; }
  });
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [backendStale, setBackendStale] = useState(false);
  const [exercisesFailed, setExercisesFailed] = useState(false);
  const counter = useRef(0);
  const makeTab = (opts: Partial<TabDef> = {}): TabDef => {
    counter.current += 1;
    return { id: `tab-${counter.current}`, exerciseId: null, initialDoc: null, defaultName: `untitled-${counter.current}.py`, ...opts };
  };
  const [tabs, setTabs] = useState<TabDef[]>(() => [makeTab()]);
  const [activeId, setActiveId] = useState("");
  const [metas, setMetas] = useState<Record<string, TabMeta>>({});
  const currentId = tabs.some((t) => t.id === activeId) ? activeId : tabs[0]?.id ?? "";

  // Settings and progress are shared by every tab.
  useEffect(() => {
    try { localStorage.setItem("codementor_settings", JSON.stringify(settings)); } catch { /* best-effort */ }
  }, [settings]);
  const markCompleted = useCallback((id: string) => {
    setCompleted((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      try { localStorage.setItem("codementor_completed", JSON.stringify(next)); } catch { /* best-effort */ }
      return next;
    });
  }, []);

  // The exercise list is fetched once for the whole window. The backend may still be
  // starting (a few seconds when packaged), so retry quietly first.
  useEffect(() => {
    let cancelled = false;
    let tries = 0;
    const load = () => {
      fetch(`${BACKEND_URL}/exercises`)
        .then((res) => res.json())
        .then((data: Exercise[]) => { if (!cancelled) { setExercises(data); setExercisesFailed(false); } })
        .catch(() => {
          if (cancelled) return;
          tries += 1;
          if (tries < 40) setTimeout(load, 750);
          else setExercisesFailed(true);
        });
    };
    load();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let tries = 0;
    const check = () =>
      fetch(`${BACKEND_URL}/health`)
        .then((r) => r.json())
        .then((d) => setBackendStale(d.version !== BUILD))
        .catch(() => { if (++tries < 40) setTimeout(check, 750); });
    check();
  }, []);

  const onMeta = useCallback((id: string, meta: TabMeta) => {
    setMetas((m) => {
      const old = m[id];
      if (old && old.title === meta.title && old.dirty === meta.dirty && old.running === meta.running && old.pristine === meta.pristine) return m;
      return { ...m, [id]: meta };
    });
  }, []);

  const metasRef = useRef(metas);
  metasRef.current = metas;

  // Open a new tab, or replace the one that asked if it is still untouched (no stray empty tabs).
  const openTab = (opts: Partial<TabDef>, replaceId?: string) => {
    const tab = makeTab(opts);
    setTabs((prev) => {
      const replaceable = replaceId && metasRef.current[replaceId]?.pristine && prev.length > 0;
      return replaceable ? prev.map((t) => (t.id === replaceId ? tab : t)) : [...prev, tab];
    });
    setActiveId(tab.id);
  };

  const newTab = () => openTab({});

  const closeTab = (id: string) => {
    const meta = metasRef.current[id];
    if (meta?.running && !window.confirm("A program is still running in this tab. Close it and stop the program?")) return;
    if (meta?.dirty && !window.confirm(`"${meta.title}" has unsaved changes. Close it anyway?`)) return;
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === id);
      if (idx < 0) return prev;
      const next = prev.filter((t) => t.id !== id);
      if (next.length === 0) { const fresh = makeTab(); setActiveId(fresh.id); return [fresh]; }
      if (id === currentId) setActiveId(next[Math.min(idx, next.length - 1)].id);
      return next;
    });
    setMetas((m) => { const { [id]: _gone, ...rest } = m; return rest; });
  };

  const pickExercise = (fromId: string, exerciseId: string) => {
    const existing = tabs.find((t) => t.exerciseId === exerciseId);
    if (existing) { setActiveId(existing.id); return; }
    openTab({ exerciseId }, fromId);
  };

  const openDocument = (fromId: string, doc: TabDoc) => {
    const existing = doc.path ? tabs.find((t) => t.initialDoc?.path === doc.path) : undefined;
    if (existing) { setActiveId(existing.id); return; }
    openTab({ initialDoc: doc }, fromId);
  };

  // Keyboard: Ctrl+T new tab, Ctrl+W close tab, Ctrl+Tab / Ctrl+Shift+Tab (or PageDown/PageUp) switch.
  const shortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutRef.current = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === "t") { e.preventDefault(); newTab(); }
    else if (key === "w") { e.preventDefault(); closeTab(currentId); }
    else if (key === "tab" || key === "pagedown" || key === "pageup") {
      e.preventDefault();
      const dir = key === "pageup" || (key === "tab" && e.shiftKey) ? -1 : 1;
      const idx = tabs.findIndex((t) => t.id === currentId);
      setActiveId(tabs[(idx + dir + tabs.length) % tabs.length].id);
    }
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcutRef.current(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  return (
    <div className="app">
      <div className="titlebar">
        <div className="brand">
          <span className="brand-dot" />
          CodeMentor
          <span style={{ fontSize: 10, fontWeight: 400, color: "var(--muted)", WebkitTextFillColor: "var(--muted)" }} title="Build id - the backend must show the same one">{BUILD}</span>
        </div>
        <div className="tabstrip" role="tablist">
          {tabs.map((t) => {
            const m = metas[t.id];
            const title = m?.title ?? t.defaultName;
            return (
              <div
                key={t.id}
                role="tab"
                className={`tab ${t.id === currentId ? "active" : ""}`}
                onClick={() => setActiveId(t.id)}
                onAuxClick={(e) => { if (e.button === 1) closeTab(t.id); }}
                title={title}
              >
                {m?.running && <span className="tab-run" title="Running" />}
                <span className="tab-title">{title}</span>
                {m?.dirty && <span className="tab-dirty" title="Unsaved changes">{"\u25CF"}</span>}
                <button className="tab-close" title="Close tab (Ctrl+W)" onClick={(e) => { e.stopPropagation(); closeTab(t.id); }}>{"\u00D7"}</button>
              </div>
            );
          })}
          <button className="tab-new" title="New tab (Ctrl+T)" onClick={newTab}>+</button>
        </div>
        <div className="titlebar-spacer" />
        {window.electronWindow && (
          <div className="win-controls">
            <button className="winctl-btn" title="Minimize" onClick={() => window.electronWindow?.minimize()}>{"\u2500"}</button>
            <button className="winctl-btn" title="Maximize / Restore" onClick={() => window.electronWindow?.maximize()}>{"\u25A2"}</button>
            <button className="winctl-btn close" title="Close" onClick={() => window.electronWindow?.close()}>{"\u2715"}</button>
          </div>
        )}
      </div>

      {backendStale && (
        <div style={{ background: "#5a1d2c", color: "#ffd9e0", fontSize: 12, padding: "6px 14px" }}>
          The backend is from an older update (build mismatch). Replace the backend files from the latest zip, run pip install -r requirements.txt, and restart CodeMentor.
        </div>
      )}
      {exercisesFailed && (
        <div style={{ background: "#5a1d2c", color: "#ffd9e0", fontSize: 12, padding: "6px 14px" }}>
          Could not reach the backend to load the exercises. Check that it is running (see the [backend] lines in the terminal).
        </div>
      )}

      <div className="workspaces">
        {tabs.map((t) => (
          <Workspace
            key={t.id}
            active={t.id === currentId}
            defaultName={t.defaultName}
            exerciseId={t.exerciseId}
            initialDoc={t.initialDoc}
            exercises={exercises}
            settings={settings}
            setSettings={setSettings}
            completed={completed}
            markCompleted={markCompleted}
            onMeta={(meta) => onMeta(t.id, meta)}
            onPickExercise={(id) => pickExercise(t.id, id)}
            onNewTab={newTab}
            onOpenDocument={(doc) => openDocument(t.id, doc)}
          />
        ))}
      </div>
    </div>
  );
}
