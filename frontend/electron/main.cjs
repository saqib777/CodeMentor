const { app, BrowserWindow, Menu, ipcMain, dialog, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn, execFileSync } = require("child_process");
const http = require("http");

// Kept from troubleshooting - harmless, and rules the sandbox out quickly if
// a window ever fails to open on a different machine.
app.commandLine.appendSwitch("no-sandbox");

// No File/Edit/View/Window/Help bar - the in-app header carries the controls.
Menu.setApplicationMenu(null);

const isDev = !app.isPackaged;
const BACKEND_PORT = 8000;

let win = null;
let backendProcess = null;

// Only one copy at a time: a second copy would fight the first over port 8000.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}
app.on("second-instance", () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

// ---------------------------------------------------------------- backend

function resolveDevPython(backendDir) {
  const candidates = [
    path.join(backendDir, "venv", "Scripts", "python.exe"), // Windows
    path.join(backendDir, "venv", "bin", "python"), // macOS / Linux
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return process.platform === "win32" ? "python" : "python3";
}

// Where the installed app keeps the Groq key: a small .env file in the user's
// app-data folder (survives reinstalls, never inside the install directory).
function ensureUserEnvFile() {
  const envPath = path.join(app.getPath("userData"), ".env");
  if (!fs.existsSync(envPath)) {
    fs.mkdirSync(path.dirname(envPath), { recursive: true });
    const bundled = path.join(process.resourcesPath, "backend", "bundled.env");
    if (fs.existsSync(bundled)) fs.copyFileSync(bundled, envPath);
    else fs.writeFileSync(envPath, "GROQ_API_KEY=\n");
  }
  return envPath;
}

function hasApiKey(envPath) {
  try {
    const text = fs.readFileSync(envPath, "utf8");
    const m = text.match(/^\s*GROQ_API_KEY\s*=\s*(\S+)/m);
    return !!m && m[1] !== "paste_your_key_here";
  } catch {
    return false;
  }
}

function startBackend() {
  let command;
  let args;
  let options;

  if (isDev) {
    const backendDir = path.join(__dirname, "..", "..", "backend");
    command = resolveDevPython(backendDir);
    args = ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", String(BACKEND_PORT)];
    options = { cwd: backendDir, windowsHide: true };
  } else {
    const backendDir = path.join(process.resourcesPath, "backend");
    command = path.join(backendDir, process.platform === "win32" ? "codementor-backend.exe" : "codementor-backend");
    args = [];
    options = {
      cwd: backendDir,
      windowsHide: true, // no black console window next to the app
      env: { ...process.env, CODEMENTOR_ENV_FILE: ensureUserEnvFile(), CODEMENTOR_PORT: String(BACKEND_PORT) },
    };
  }

  backendProcess = spawn(command, args, options);
  backendProcess.stdout.on("data", (d) => process.stdout.write(`[backend] ${d}`));
  backendProcess.stderr.on("data", (d) => process.stderr.write(`[backend] ${d}`));
  backendProcess.on("error", (err) => console.error("[startup] could not start backend:", err.message));
  backendProcess.on("exit", (code) => console.log(`[backend] exited with code ${code}`));
}

function stopBackend() {
  if (!backendProcess) return;
  const pid = backendProcess.pid;
  backendProcess = null;
  if (process.platform === "win32" && pid) {
    // On Windows a venv's python.exe starts the real Python as a CHILD. Killing only
    // the parent used to leave the real backend running in the background, still
    // holding port 8000 - and answering with old code on the next launch.
    try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); } catch { /* already gone */ }
  } else if (pid) {
    try { process.kill(pid); } catch { /* already gone */ }
  }
}

// Is whatever is listening on our port a CodeMentor-style backend? (GET /health -> {"status":"ok"})
function isOurBackendUp() {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: BACKEND_PORT, path: "/health", timeout: 1500 }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => { try { resolve(JSON.parse(body).status === "ok"); } catch { resolve(false); } });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}

// A backend left over from an earlier session would keep serving OLD code and make the new
// one fail to start ("address already in use"). Stop it so the one we start is the one used.
async function freeBackendPort() {
  if (process.platform !== "win32") return;
  if (!(await isOurBackendUp())) return;
  try {
    const out = execFileSync("netstat", ["-ano", "-p", "tcp"], { encoding: "utf8", windowsHide: true });
    const pids = new Set();
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$/);
      if (m && Number(m[1]) === BACKEND_PORT && m[2] !== "0") pids.add(m[2]);
    }
    for (const pid of pids) {
      console.log(`[startup] stopping an old backend still running on port ${BACKEND_PORT} (pid ${pid})`);
      try { execFileSync("taskkill", ["/PID", pid, "/T", "/F"], { windowsHide: true, stdio: "ignore" }); } catch { /* ignore */ }
    }
  } catch (err) {
    console.error("[startup] could not check port", BACKEND_PORT, err.message);
  }
}

async function warnIfNoApiKey() {
  if (isDev) return; // in development the key lives in backend/.env as before
  const envPath = path.join(app.getPath("userData"), ".env");
  if (hasApiKey(envPath)) return;
  const { response } = await dialog.showMessageBox(win, {
    type: "info",
    title: "CodeMentor needs a Groq API key",
    message: "The AI tutor needs a Groq API key.",
    detail:
      "Open the settings file, put your key after GROQ_API_KEY= (no spaces or quotes), save it, " +
      "then restart CodeMentor. Until then you can still write and run code, but the tutor won't respond.",
    buttons: ["Open settings file", "Later"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) shell.openPath(envPath);
}

// ----------------------------------------------------------------- window

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: "#15141c",
    frame: false, // the app's own header is the title bar
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  win.webContents.on("did-fail-load", (event, errorCode, errorDescription, validatedURL) => {
    console.error("=== LOAD FAILED ===", { validatedURL, errorCode, errorDescription });
  });

  const indexPath = path.join(__dirname, "..", "dist", "index.html");
  if (!fs.existsSync(indexPath)) {
    console.error(`[startup] ${indexPath} does not exist yet - run "npm run build" first.`);
  }
  win.loadFile(indexPath);

  // DevTools used to open on every dev launch, which looked like a stray
  // console window. Now opt-in: set CODEMENTOR_DEVTOOLS=1 when you want them.
  if (process.env.CODEMENTOR_DEVTOOLS === "1") {
    win.webContents.openDevTools({ mode: "detach" });
  }

  win.on("closed", () => {
    win = null;
  });
}

// Registered once, at module scope, so re-creating the window never double-registers.
ipcMain.on("window-minimize", () => win?.minimize());
ipcMain.on("window-maximize", () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on("window-close", () => win?.close());

// Native file dialogs. "Save as" to an existing file gets the operating
// system's own "replace this file?" warning for free.
ipcMain.handle("file-open", async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ["openFile"],
    filters: [{ name: "Python and text files", extensions: ["py", "txt"] }, { name: "All files", extensions: ["*"] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const filePath = r.filePaths[0];
  return { path: filePath, name: path.basename(filePath), content: fs.readFileSync(filePath, "utf8") };
});

ipcMain.handle("file-save", async (_event, { content, path: existingPath, suggestedName }) => {
  let target = existingPath;
  if (!target) {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: suggestedName || "code.py",
      filters: [{ name: "Python", extensions: ["py"] }, { name: "All files", extensions: ["*"] }],
    });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, content, "utf8");
  return { path: target, name: path.basename(target) };
});

app.whenReady().then(async () => {
  if (!gotLock) return; // a second copy was started - the first one keeps running
  await freeBackendPort();
  startBackend();
  createWindow();
  win.webContents.once("did-finish-load", () => warnIfNoApiKey());
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  stopBackend();
  app.quit();
});
app.on("before-quit", stopBackend);
process.on("exit", stopBackend);
