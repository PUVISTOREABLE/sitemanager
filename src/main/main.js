"use strict";

const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, dialog, ipcMain, Menu } = require("electron");
const { SiteManager } = require("../core/manager");
const { validateLabel } = require("../core/labels");
const updater = require("./updater");

const APP_NAME = "Pengelola Situs";
const GIT_TIMEOUT_MS = 5000;

let mainWindow = null;
let previewWindow = null;
let busy = false;
let abortController = null;

app.setName(APP_NAME);

function appTitle() {
  return `${APP_NAME} - ver ${app.getVersion()}`;
}

function isRepoRoot(candidate) {
  if (!candidate) return false;
  const checks = [".git", "wrangler.toml", "package.json", "src/index.js", "public/sites"];
  return checks.every((entry) => fs.existsSync(path.join(candidate, entry)));
}

function findRepoRoot(start) {
  let current = path.resolve(start);
  for (let depth = 0; depth < 8; depth++) {
    if (isRepoRoot(current)) return current;

    // The desktop app lives outside the worker repo, usually as a sibling.
    const sibling = path.join(path.dirname(current), "oneworker");
    if (isRepoRoot(sibling)) return sibling;

    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function settingsPath() {
  return path.join(app.getPath("userData"), "settings.json");
}

function readSavedRepo() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), "utf8"));
    if (typeof parsed.repoRoot !== "string") return null;
    const saved = parsed.repoRoot.trim();
    return saved ? path.resolve(saved) : null;
  } catch {
    return null;
  }
}

function saveRepo(repoRoot) {
  const target = settingsPath();
  const temp = `${target}.tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const payload = JSON.stringify({ repoRoot: path.resolve(repoRoot) }, null, 2);
    fs.writeFileSync(temp, payload, "utf8");
    fs.renameSync(temp, target);
  } catch {
    // A failed settings write must not block the current session.
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Ignore cleanup failures.
    }
  }
}

function detectRepoRoot() {
  const saved = readSavedRepo();
  if (isRepoRoot(saved)) return saved;
  const candidates = [
    process.cwd(),
    app.getAppPath(),
    path.dirname(process.execPath),
    path.dirname(path.dirname(process.execPath)),
    path.dirname(path.dirname(path.dirname(process.execPath))),
  ];
  for (const candidate of candidates) {
    const found = findRepoRoot(candidate);
    if (found) {
      saveRepo(found);
      return found;
    }
  }
  return null;
}

function activeRepo() {
  const repo = detectRepoRoot();
  if (!repo) {
    const error = new Error(
      "Folder repo oneworker belum dipilih. Pilih folder yang berisi wrangler.toml, src/index.js, dan public/sites."
    );
    error.code = "NO_REPO";
    throw error;
  }
  return repo;
}

function gitVersion() {
  return new Promise((resolve) => {
    execFile("git", ["--version"], { timeout: GIT_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      resolve(error ? null : stdout.trim());
    });
  });
}

async function describeRepo(repoRoot) {
  const manager = new SiteManager(repoRoot);
  const [data, git, gitIdentity] = await Promise.all([
    manager.listSites(),
    gitVersion(),
    manager.readGitIdentity(),
  ]);
  return { ok: true, ...data, gitVersion: git, gitIdentity };
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

async function runOperation(kind, label, work) {
  if (busy) {
    return { ok: false, error: "Operasi lain masih berjalan. Tunggu sampai selesai." };
  }

  let repoRoot;
  try {
    repoRoot = activeRepo();
  } catch (error) {
    return { ok: false, error: error.message };
  }

  busy = true;
  abortController = new AbortController();
  send("operation:start", { kind, label });

  const manager = new SiteManager(repoRoot, {
    signal: abortController.signal,
    onLog: (entry) => send("operation:log", entry),
  });

  try {
    const result = await work(manager);
    send("operation:end", { kind, label, ok: true });
    return { ok: true, ...result };
  } catch (error) {
    send("operation:log", { type: "error", text: error.message });
    send("operation:end", { kind, label, ok: false, error: error.message });
    return { ok: false, error: error.message };
  } finally {
    busy = false;
    abortController = null;
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 820,
    minHeight: 560,
    title: appTitle(),
    backgroundColor: "#eef1f2",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  if (!app.isPackaged) {
    mainWindow.webContents.on("before-input-event", (event, input) => {
      if (input.type === "keyDown" && input.key === "F12") {
        mainWindow.webContents.toggleDevTools();
      }
    });
  }
}

ipcMain.handle("app:bootstrap", async () => {
  const version = app.getVersion();
  try {
    const repoRoot = detectRepoRoot();
    if (!repoRoot) {
      return {
        ok: true,
        version,
        repoRoot: null,
        gitVersion: await gitVersion(),
        message:
          "Pilih folder repo oneworker. Folder itu harus berisi wrangler.toml, src/index.js, dan public/sites.",
      };
    }
    return { ...(await describeRepo(repoRoot)), version };
  } catch (error) {
    return { ok: false, version, error: error.message };
  }
});

ipcMain.handle("repo:choose", async () => {
  if (busy) return { ok: false, error: "Tunggu operasi yang sedang berjalan." };
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Pilih folder repo oneworker",
    properties: ["openDirectory"],
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { ok: true, cancelled: true };
  }
  const repoRoot = path.resolve(result.filePaths[0]);
  if (!isRepoRoot(repoRoot)) {
    return {
      ok: false,
      error:
        "Folder itu bukan repo oneworker. Pastikan ada wrangler.toml, src/index.js, package.json, dan public/sites.",
    };
  }
  saveRepo(repoRoot);
  try {
    return await describeRepo(repoRoot);
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle("sites:list", async () => {
  try {
    return await describeRepo(activeRepo());
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle("sites:add", (event, payload) =>
  runOperation("add", payload?.label, (manager) => manager.addSite(payload))
);

ipcMain.handle("sites:edit", (event, payload) =>
  runOperation("edit", payload?.nextLabel || payload?.label, (manager) =>
    manager.editSite(payload)
  )
);

ipcMain.handle("sites:remove", (event, payload) =>
  runOperation("remove", payload?.label, (manager) => manager.removeSite(payload))
);

ipcMain.handle("repo:sync", () => runOperation("sync", "oneworker", (manager) => manager.sync()));

ipcMain.handle("repo:push", () =>
  runOperation("push", "oneworker", (manager) => manager.pushToOrigin())
);

ipcMain.handle("git:identity", async () => {
  try {
    const manager = new SiteManager(activeRepo());
    return { ok: true, ...(await manager.readGitIdentity()) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle("git:setIdentity", (event, payload) =>
  runOperation("identity", "oneworker", async (manager) => ({
    identity: await manager.setGitIdentity(payload),
  }))
);

ipcMain.handle("operation:cancel", () => {
  if (!busy || !abortController) return { ok: true, cancelled: false };
  abortController.abort();
  return { ok: true, cancelled: true };
});

function failurePage(url, description) {
  const safeUrl = String(url).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
  const safeDescription = String(description).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    `<!doctype html><meta charset="utf-8"><title>Preview gagal</title>` +
      `<body style="font:15px system-ui;padding:32px;color:#222">` +
      `<h2>Preview gagal</h2><p>${safeDescription}</p><p><code>${safeUrl}</code></p>` +
      `</body>`
  )}`;
}

function openPreview(url, label) {
  if (previewWindow && !previewWindow.isDestroyed()) {
    previewWindow.setTitle(`Preview — ${label}`);
    previewWindow.loadURL(url).catch(() => {});
    if (previewWindow.isMinimized()) previewWindow.restore();
    previewWindow.show();
    previewWindow.focus();
    return;
  }

  previewWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    parent: mainWindow,
    title: `Preview — ${label}`,
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  previewWindow.setMenuBarVisibility(false);
  previewWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  previewWindow.webContents.on("did-fail-load", (event, code, description, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3 || !previewWindow || previewWindow.isDestroyed()) return;
    previewWindow.loadURL(failurePage(failedUrl || url, description)).catch(() => {});
  });
  previewWindow.on("closed", () => {
    previewWindow = null;
  });
  previewWindow.loadURL(url).catch(() => {});
}

ipcMain.handle("site:preview", async (event, payload) => {
  try {
    const repoRoot = activeRepo();
    const manager = new SiteManager(repoRoot);
    const rootDomain = await manager.readRootDomain();
    const label = validateLabel(payload?.label, rootDomain);
    const url = `https://${label}.${rootDomain}/`;
    openPreview(url, label);
    return { ok: true, url };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle("update:state", () => updater.getState());

ipcMain.handle("update:check", () => updater.checkNow());

ipcMain.handle("update:install", async () => {
  if (busy) {
    return { ok: false, error: "Tunggu operasi selesai sebelum memasang pembaruan." };
  }
  const info = updater.getState();
  if (info.status !== "downloaded") {
    return { ok: false, error: "Belum ada pembaruan yang siap dipasang." };
  }

  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "question",
    buttons: ["Restart & pasang", "Nanti"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
    title: "Pasang pembaruan",
    message: `${APP_NAME} ${info.version} siap dipasang.`,
    detail: "Aplikasi akan ditutup, pembaruan dipasang, lalu aplikasi dibuka kembali.",
  });
  if (response !== 0) return { ok: true, cancelled: true };
  return updater.install();
});

const hasLock = app.requestSingleInstanceLock();

if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    createWindow();
    updater.start({ send });
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("before-quit", () => {
    if (abortController) abortController.abort();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
