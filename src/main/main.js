"use strict";

const { execFile } = require("child_process");
const { promisify } = require("util");
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, WebContentsView, dialog, ipcMain, Menu } = require("electron");
const { SiteManager } = require("../core/manager");
const { validateLabel } = require("../core/labels");
const updater = require("./updater");

const APP_NAME = "Pengelola Situs";
const GIT_TIMEOUT_MS = 5000;
const CLONE_TIMEOUT_MS = 5 * 60 * 1000;
const PREVIEW_TOOLBAR_HEIGHT = 56;
const PREVIEW_PADDING = 16;
const PREVIEW_TABLET = {
  label: "iPad Air",
  width: 820,
  height: 1180,
  dpr: 2,
  platform: "iPad",
  ua:
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 " +
    "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
};
const ANDROID_PLATFORM = "Linux armv8l";
const ANDROID_UA = (model) =>
  `Mozilla/5.0 (Linux; Android 14; ${model}) AppleWebKit/537.36 ` +
  "(KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const PREVIEW_PHONES = {
  iphone: {
    label: "iPhone 15 Pro",
    width: 393,
    height: 852,
    dpr: 3,
    platform: "iPhone",
    ua:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 " +
      "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  },
  samsung: {
    label: "Samsung Galaxy S24",
    width: 360,
    height: 780,
    dpr: 3,
    platform: ANDROID_PLATFORM,
    ua: ANDROID_UA("SM-S921B"),
  },
  google: {
    label: "Google Pixel 8",
    width: 412,
    height: 915,
    dpr: 2.625,
    platform: ANDROID_PLATFORM,
    ua: ANDROID_UA("Pixel 8"),
  },
  xiaomi: {
    label: "Xiaomi 14",
    width: 393,
    height: 873,
    dpr: 3,
    platform: ANDROID_PLATFORM,
    ua: ANDROID_UA("23127PN0CG"),
  },
  oneplus: {
    label: "OnePlus 12",
    width: 360,
    height: 800,
    dpr: 3,
    platform: ANDROID_PLATFORM,
    ua: ANDROID_UA("PJD110"),
  },
};
const ONEWORKER_URLS = [
  "https://github.com/puireswote/oneworker.git",
  "git@github.com:puireswote/oneworker.git",
];
const execFileAsync = promisify(execFile);

let mainWindow = null;
let previewWindow = null;
let previewView = null;
let previewMode = "desktop";
let previewDevice = "iphone";
let previewEmulationChain = Promise.resolve();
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

async function originUrl(repoRoot) {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["-C", repoRoot, "remote", "get-url", "origin"],
      {
        timeout: GIT_TIMEOUT_MS,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      }
    );
    return stdout.trim();
  } catch {
    return "";
  }
}

async function removeRepoDirectory(target) {
  try {
    await fs.promises.rm(target, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  } catch {
    // Fall back to Windows rmdir for locked/hidden files.
  }
  if (process.platform === "win32" && fs.existsSync(target)) {
    await execFileAsync("cmd.exe", ["/c", "rmdir", "/s", "/q", target], {
      timeout: 120000,
      windowsHide: true,
    }).catch(() => {});
  }
  if (fs.existsSync(target)) {
    throw new Error(
      `Gagal menghapus folder ${target}. Tutup aplikasi lain yang memakainya lalu coba lagi.`
    );
  }
}

async function cloneRepo(repoRoot, knownOrigin) {
  const urls = [...new Set([knownOrigin, ...ONEWORKER_URLS].filter(Boolean))];
  let lastError = null;
  for (const url of urls) {
    send("operation:log", { type: "info", text: `Clone ulang ${url}...` });
    try {
      await execFileAsync(
        "git",
        ["clone", "--no-recurse-submodules", "--", url, repoRoot],
        {
          timeout: CLONE_TIMEOUT_MS,
          windowsHide: true,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        }
      );
      if (!fs.existsSync(path.join(repoRoot, ".git"))) {
        throw new Error("Clone selesai tetapi folder .git tidak ditemukan.");
      }
      return;
    } catch (error) {
      lastError = error;
      await removeRepoDirectory(repoRoot);
    }
  }
  throw new Error(`Clone ulang oneworker gagal: ${lastError?.message || "tidak ada URL yang cocok"}`);
}

async function resetRepository(repoRoot) {
  const origin = await originUrl(repoRoot);
  send("operation:log", { type: "info", text: `Menghapus ${repoRoot}...` });
  await removeRepoDirectory(repoRoot);
  await cloneRepo(repoRoot, origin);
  send("operation:log", { type: "info", text: "Clone ulang oneworker selesai." });
}

async function confirmRepoReset(repoRoot, error) {
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: "warning",
    buttons: ["Hapus & clone ulang", "Batal"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: "Konflik pull",
    message: "Pull otomatis mengalami konflik.",
    detail:
      `Folder ${repoRoot} akan dihapus dan di-clone ulang dari origin. ` +
      `Perubahan lokal yang belum di-push akan hilang.\n\n${error.message}`,
  });
  return response === 0;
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
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await work(manager);
        send("operation:end", { kind, label, ok: true });
        return { ok: true, ...result };
      } catch (error) {
        let failure = error;
        if (attempt === 0 && error?.conflict && (await confirmRepoReset(repoRoot, error))) {
          try {
            await resetRepository(repoRoot);
            continue;
          } catch (resetError) {
            failure = resetError;
          }
        }
        send("operation:log", { type: "error", text: failure.message });
        send("operation:end", { kind, label, ok: false, error: failure.message });
        return { ok: false, error: failure.message };
      }
    }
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

function layoutPreview() {
  if (!previewWindow || previewWindow.isDestroyed() || !previewView) return;
  const [width, height] = previewWindow.getContentSize();
  const available = Math.max(320, width - PREVIEW_PADDING * 2);
  const phone = PREVIEW_PHONES[previewDevice] || PREVIEW_PHONES.iphone;
  const desired =
    previewMode === "phone"
      ? phone.width
      : previewMode === "tablet"
        ? PREVIEW_TABLET.width
        : available;
  const viewWidth = Math.min(desired, available);
  const x = Math.round((width - viewWidth) / 2);
  const y = PREVIEW_TOOLBAR_HEIGHT + PREVIEW_PADDING;
  const viewHeight = Math.max(120, height - y - PREVIEW_PADDING);
  previewView.setBounds({ x, y, width: viewWidth, height: viewHeight });
}

async function applyPreviewEmulation() {
  previewEmulationChain = previewEmulationChain
    .then(async () => {
      if (!previewView || !previewWindow || previewWindow.isDestroyed()) return;
      const dbg = previewView.webContents.debugger;

      if (previewMode === "desktop") {
        if (!dbg.isAttached()) return;
        await dbg.sendCommand("Emulation.clearDeviceMetricsOverride");
        await dbg.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: false });
        await dbg.sendCommand("Emulation.setEmulatedMedia", { features: [] });
        try {
          dbg.detach();
        } catch {
          // Already detached.
        }
        return;
      }

      try {
        if (!dbg.isAttached()) dbg.attach("1.3");
      } catch {
        return;
      }

      const device =
        previewMode === "tablet"
          ? PREVIEW_TABLET
          : PREVIEW_PHONES[previewDevice] || PREVIEW_PHONES.iphone;
      const bounds = previewView.getBounds();
      await dbg.sendCommand("Emulation.setDeviceMetricsOverride", {
        width: bounds.width,
        height: bounds.height,
        deviceScaleFactor: device.dpr,
        mobile: true,
        screenWidth: device.width,
        screenHeight: device.height,
        positionX: 0,
        positionY: 0,
        screenOrientation: { type: "portraitPrimary", angle: 0 },
      });
      await dbg.sendCommand("Emulation.setTouchEmulationEnabled", {
        enabled: true,
        maxTouchPoints: 5,
      });
      await dbg.sendCommand("Emulation.setUserAgentOverride", {
        userAgent: device.ua,
        platform: device.platform,
      });
      await dbg.sendCommand("Emulation.setEmulatedMedia", {
        features: [
          { name: "hover", value: "none" },
          { name: "pointer", value: "coarse" },
        ],
      });
    })
    .catch(() => {});
  return previewEmulationChain;
}

async function openPreview(url, label) {
  if (previewWindow && !previewWindow.isDestroyed() && previewView) {
    previewWindow.setTitle(`Preview — ${label}`);
    layoutPreview();
    await applyPreviewEmulation();
    previewView.webContents.loadURL(url).catch(() => {});
    if (previewWindow.isMinimized()) previewWindow.restore();
    previewWindow.show();
    previewWindow.focus();
    return;
  }

  previewMode = "desktop";
  previewDevice = "iphone";
  previewWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 640,
    minHeight: 480,
    parent: mainWindow,
    title: `Preview — ${label}`,
    autoHideMenuBar: true,
    backgroundColor: "#e6ebee",
    webPreferences: {
      preload: path.join(__dirname, "..", "preview-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  previewWindow.setMenuBarVisibility(false);
  previewWindow.loadFile(path.join(__dirname, "..", "renderer", "preview.html"));

  previewView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  previewWindow.contentView.addChildView(previewView);
  previewView.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  previewView.webContents.on(
    "did-fail-load",
    (event, code, description, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3 || !previewWindow || previewWindow.isDestroyed()) return;
      previewView.webContents.loadURL(failurePage(failedUrl || url, description)).catch(() => {});
    }
  );
  previewWindow.on("resize", () => {
    layoutPreview();
    applyPreviewEmulation();
  });
  previewWindow.on("closed", () => {
    try {
      if (previewView?.webContents?.debugger?.isAttached()) {
        previewView.webContents.debugger.detach();
      }
    } catch {
      // The webContents may already be destroyed.
    }
    previewWindow = null;
    previewView = null;
  });
  layoutPreview();
  await applyPreviewEmulation();
  previewView.webContents.loadURL(url).catch(() => {});
}

ipcMain.handle("preview:set-mode", async (event, mode, device) => {
  if (!previewWindow || event.sender !== previewWindow.webContents) {
    return { ok: false };
  }
  if (!["phone", "tablet", "desktop"].includes(mode)) {
    return { ok: false };
  }
  if (device && !Object.prototype.hasOwnProperty.call(PREVIEW_PHONES, device)) {
    return { ok: false };
  }
  previewMode = mode;
  if (device) previewDevice = device;
  layoutPreview();
  await applyPreviewEmulation();
  if (previewView) previewView.webContents.reload();
  return { ok: true, mode, device: previewDevice };
});

ipcMain.handle("site:preview", async (event, payload) => {
  try {
    const repoRoot = activeRepo();
    const manager = new SiteManager(repoRoot);
    const rootDomain = await manager.readRootDomain();
    const label = validateLabel(payload?.label, rootDomain);
    const url = `https://${label}.${rootDomain}/`;
    await openPreview(url, label);
    return { ok: true, url };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle("qr:save", async (event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { ok: false, error: "Jendela utama tidak tersedia." };
  }
  const format = payload?.format === "svg" ? "svg" : payload?.format === "png" ? "png" : "";
  if (!format) {
    return { ok: false, error: "Format file QR tidak valid." };
  }
  const rawName = String(payload?.filename || "qrcode")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const baseName = rawName || "qrcode";
  const defaultPath = path.join(app.getPath("downloads"), `${baseName}.${format}`);
  const filters =
    format === "svg"
      ? [{ name: "Gambar SVG", extensions: ["svg"] }]
      : [{ name: "Gambar PNG", extensions: ["png"] }];

  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: "Simpan QR Code",
    defaultPath,
    filters,
  });
  if (canceled || !filePath) return { ok: true, cancelled: true };

  try {
    if (format === "svg") {
      if (typeof payload?.svg !== "string" || !payload.svg.startsWith("<svg")) {
        return { ok: false, error: "Data SVG tidak valid." };
      }
      await fs.promises.writeFile(filePath, payload.svg, "utf8");
    } else {
      const dataUrl = String(payload?.dataUrl || "");
      const prefix = "data:image/png;base64,";
      if (!dataUrl.startsWith(prefix)) {
        return { ok: false, error: "Data PNG tidak valid." };
      }
      const buffer = Buffer.from(dataUrl.slice(prefix.length), "base64");
      await fs.promises.writeFile(filePath, buffer);
    }
    return { ok: true, filePath };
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
