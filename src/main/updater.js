"use strict";

const { app } = require("electron");

const FIRST_CHECK_DELAY_MS = 5000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const state = {
  status: "idle",
  currentVersion: app.getVersion(),
  message: "",
};

let sendState = () => {};
let autoUpdater = null;
let started = false;
let inFlight = null;

function emit(patch) {
  Object.assign(state, patch, { currentVersion: app.getVersion() });
  sendState("update:state", { ...state });
}

function errorMessage(error) {
  const raw = String(error?.message || error || "").replace(/\s+/g, " ").trim();
  if (/404|not found|latest\.yml/i.test(raw)) {
    return "Feed pembaruan tidak ditemukan. Pastikan rilis GitHub dapat diakses publik dan berisi latest.yml.";
  }
  return raw.slice(0, 300) || "Gagal memeriksa pembaruan.";
}

function check() {
  if (!autoUpdater || inFlight) return inFlight;
  if (state.status === "available" || state.status === "downloading" || state.status === "downloaded") {
    return Promise.resolve();
  }

  inFlight = autoUpdater
    .checkForUpdates()
    .catch((error) => {
      emit({ status: "error", message: errorMessage(error) });
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

function start({ send }) {
  if (started) return;
  started = true;
  sendState = send;
  state.currentVersion = app.getVersion();

  if (!app.isPackaged || process.platform !== "win32") {
    emit({
      status: "disabled",
      message: app.isPackaged
        ? "Pembaruan otomatis hanya tersedia untuk Windows."
        : "Pembaruan otomatis aktif di versi terpasang.",
    });
    return;
  }

  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch (error) {
    emit({ status: "error", message: errorMessage(error) });
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.autoRunAppAfterInstall = true;
  autoUpdater.allowPrerelease = false;

  autoUpdater.on("checking-for-update", () => {
    emit({ status: "checking", message: "Memeriksa pembaruan…" });
  });
  autoUpdater.on("update-available", (info) => {
    emit({
      status: "available",
      version: info.version,
      percent: 0,
      message: `Versi ${info.version} tersedia. Mengunduh…`,
    });
  });
  autoUpdater.on("update-not-available", (info) => {
    emit({
      status: "current",
      version: info?.version || app.getVersion(),
      message: "Aplikasi sudah versi terbaru.",
    });
  });
  autoUpdater.on("download-progress", (progress) => {
    emit({
      status: "downloading",
      percent: Math.min(100, Math.max(0, Math.round(progress.percent || 0))),
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
      message: `Mengunduh pembaruan ${Math.round(progress.percent || 0)}%…`,
    });
  });
  autoUpdater.on("update-downloaded", (info) => {
    emit({
      status: "downloaded",
      version: info.version,
      percent: 100,
      message: `Versi ${info.version} siap dipasang.`,
    });
  });
  autoUpdater.on("update-cancelled", () => {
    emit({ status: "error", message: "Unduhan pembaruan dibatalkan." });
  });
  autoUpdater.on("error", (error) => {
    emit({ status: "error", message: errorMessage(error) });
  });

  const firstCheck = setTimeout(check, FIRST_CHECK_DELAY_MS);
  firstCheck.unref?.();
  setInterval(check, CHECK_INTERVAL_MS).unref?.();
}

async function checkNow() {
  if (!app.isPackaged || process.platform !== "win32") {
    return { ok: false, error: "Pembaruan otomatis hanya tersedia di aplikasi Windows terpasang." };
  }
  if (state.status === "downloaded") {
    return { ok: true, message: "Pembaruan sudah diunduh dan siap dipasang." };
  }
  if (state.status === "downloading" || state.status === "available") {
    return { ok: true, message: "Pembaruan sedang diunduh." };
  }
  await check();
  if (state.status === "error") return { ok: false, error: state.message };
  return { ok: true };
}

function install() {
  if (!autoUpdater || state.status !== "downloaded") {
    return { ok: false, error: "Belum ada pembaruan yang siap dipasang." };
  }
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return { ok: true };
}

function getState() {
  return { ...state, currentVersion: app.getVersion() };
}

module.exports = { start, checkNow, install, getState };
