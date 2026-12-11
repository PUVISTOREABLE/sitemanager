"use strict";

const api = window.siteManager;
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_LOG_NODES = 4000;

const state = {
  repoRoot: null,
  rootDomain: "",
  branch: "",
  sites: [],
  query: "",
  busy: false,
  deleteSite: null,
  editSite: null,
  qrSvg: "",
  qrSiteLabel: "",
  logVisible: false,
  update: null,
  updateFlashTimer: 0,
  updateBannerDismissed: "",
  gitIdentity: { name: "", email: "", configured: false },
};

const el = {};

function cacheElements() {
  for (const id of [
    "workspace",
    "no-repo",
    "no-repo-message",
    "repo-path",
    "choose-repo",
    "choose-repo-empty",
    "git-identity",
    "search",
    "branch-state",
    "site-count",
    "refresh",
    "push",
    "open-add",
    "site-rows",
    "list-empty",
    "log-panel",
    "log-output",
    "log-clear",
    "log-close",
    "log-toggle",
    "status-text",
    "statusbar",
    "version-text",
    "update-status",
    "update-banner",
    "update-banner-title",
    "update-banner-message",
    "update-install",
    "update-dismiss",
    "cancel",
    "add-dialog",
    "add-form",
    "add-label",
    "add-suffix",
    "add-url",
    "add-error",
    "add-submit",
    "git-dialog",
    "git-form",
    "git-name",
    "git-email",
    "git-error",
    "git-submit",
    "delete-dialog",
    "delete-form",
    "delete-domain",
    "delete-path",
    "delete-url",
    "delete-confirm",
    "delete-confirm-label",
    "delete-error",
    "delete-submit",
    "edit-dialog",
    "edit-form",
    "edit-label",
    "edit-suffix",
    "edit-url",
    "edit-error",
    "edit-submit",
    "open-qr",
    "qr-dialog",
    "qr-form",
    "qr-text",
    "qr-caption",
    "qr-shape",
    "qr-bg",
    "qr-bg-hex",
    "qr-fg",
    "qr-fg-hex",
    "qr-module",
    "qr-module-hex",
    "qr-caption-color",
    "qr-caption-color-hex",
    "qr-preview",
    "qr-error",
    "qr-save-svg",
    "qr-save-png",
  ]) {
    el[id] = document.getElementById(id);
  }
  el.statusbar = document.querySelector(".statusbar");
}

function setStatus(message, tone = "") {
  const text = String(message || "").replace(/\s+/g, " ").trim();
  el["status-text"].textContent = text || "Siap";
  el["status-text"].title = String(message || "");
  el.statusbar.dataset.tone = tone;
}

function setBusy(value, message) {
  state.busy = value;
  el.cancel.hidden = !value;
  el.refresh.disabled = value;
  el.push.disabled = value;
  el["choose-repo"].disabled = value;
  el["choose-repo-empty"].disabled = value;
  el["open-add"].disabled = value;
  el["git-identity"].disabled = value;
  el["git-submit"].disabled = value;
  el["add-submit"].disabled = value || !el["add-form"].checkValidity();
  el["edit-submit"].disabled = value;
  el["delete-submit"].disabled =
    value || !state.deleteSite || el["delete-confirm"].value.trim() !== state.deleteSite.label;
  for (const button of el["site-rows"].querySelectorAll(".row-action.edit")) {
    button.disabled = value;
  }
  if (value && message) setStatus(message, "busy");
}

function setLogVisible(visible) {
  state.logVisible = visible;
  el["log-panel"].hidden = !visible;
  el["log-toggle"].setAttribute("aria-expanded", String(visible));
  el["log-toggle"].textContent = visible ? "Tutup log" : "Log";
}

function appendLog(entry) {
  if (!entry || typeof entry.text !== "string") return;
  const output = el["log-output"];
  const nearBottom = output.scrollHeight - output.scrollTop - output.clientHeight < 48;
  const span = document.createElement("span");
  span.className = entry.type || "stdout";
  span.textContent = entry.type === "command" ? `$ ${entry.text}\n` : entry.text;
  output.append(span);

  while (output.childNodes.length > MAX_LOG_NODES) output.firstChild.remove();
  if (nearBottom || !state.logVisible) output.scrollTop = output.scrollHeight;
}

function showStatusFromError(message) {
  setStatus(message, "error");
}

function showNoRepo(bootstrap) {
  state.repoRoot = null;
  state.sites = [];
  el.workspace.hidden = true;
  el["no-repo"].hidden = false;
  el["repo-path"].textContent = "Belum dipilih";
  el["choose-repo"].textContent = "Pilih folder repo";
  if (bootstrap?.message) el["no-repo-message"].textContent = bootstrap.message;
  setStatus(bootstrap?.gitVersion === null ? "Git tidak ditemukan di PATH." : "Pilih folder repo untuk mulai.", bootstrap?.gitVersion === null ? "error" : "");
}

function renderGitIdentityButton() {
  const identity = state.gitIdentity || {};
  const button = el["git-identity"];
  if (identity.configured) {
    delete button.dataset.tone;
    button.title =
      identity.name && identity.email
        ? `${identity.name} <${identity.email}>`
        : "Identitas git sudah diset";
  } else {
    button.dataset.tone = "warning";
    button.title = "Identitas git belum diset";
  }
}

function applyBootstrap(data) {
  if (!data.ok) {
    showNoRepo({ message: data.error || "Gagal membaca repo." });
    showStatusFromError(data.error || "Gagal membaca repo.");
    return;
  }
  if (!data.repoRoot) {
    showNoRepo(data);
    return;
  }

  state.repoRoot = data.repoRoot;
  state.rootDomain = data.rootDomain;
  state.branch = data.branch || "";
  state.sites = data.sites || [];
  state.gitIdentity = data.gitIdentity || { name: "", email: "", configured: false };
  el["no-repo"].hidden = true;
  el.workspace.hidden = false;
  el["repo-path"].textContent = data.repoRoot;
  el["repo-path"].title = data.repoRoot;
  el["choose-repo"].textContent = "Ganti folder";
  el["branch-state"].textContent = state.branch ? `Branch ${state.branch}` : "";
  el["add-suffix"].textContent = `.${data.rootDomain}`;
  renderGitIdentityButton();

  if (data.gitVersion === null) {
    setStatus("Git tidak ditemukan di PATH. Tambah dan hapus situs belum bisa dijalankan.", "error");
  } else if (!state.gitIdentity.configured) {
    setStatus(
      `${state.sites.length} situs terdaftar. Identitas git belum diset; atur sebelum commit.`,
      "error"
    );
  } else {
    setStatus(`${state.sites.length} situs terdaftar.`);
  }
  renderSites();
}

function renderSites() {
  const query = state.query.trim().toLowerCase();
  const visible = state.sites.filter((site) => {
    if (!query) return true;
    return [site.label, site.domain, site.url, site.path]
      .join(" ")
      .toLowerCase()
      .includes(query);
  });

  const rows = document.createDocumentFragment();
  for (const site of visible) {
    const tr = document.createElement("tr");
    tr.dataset.label = site.label;

    const siteCell = document.createElement("td");
    const domain = document.createElement("span");
    domain.className = "site-domain";
    domain.textContent = site.domain;
    domain.title = site.domain;
    const repo = document.createElement("span");
    repo.className = "site-repo";
    repo.textContent = site.url || site.path;
    repo.title = site.url || site.path;
    siteCell.append(domain, repo);

    const actionCell = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "row-actions";

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "button row-action edit";
    edit.title = `Ubah ${site.label}`;
    edit.innerHTML =
      '<svg class="icon" aria-hidden="true"><use href="#i-edit"/></svg><span>Ubah</span>';
    edit.addEventListener("click", () => openEdit(site));
    edit.disabled = state.busy;

    const preview = document.createElement("button");
    preview.type = "button";
    preview.className = "button row-action";
    preview.title = `Preview https://${site.domain}/`;
    preview.innerHTML =
      '<svg class="icon" aria-hidden="true"><use href="#i-eye"/></svg><span>Preview</span>';
    preview.addEventListener("click", () => previewSite(site));

    const qr = document.createElement("button");
    qr.type = "button";
    qr.className = "button row-action";
    qr.title = `Buat QR Code https://${site.domain}/`;
    qr.innerHTML =
      '<svg class="icon" aria-hidden="true"><use href="#i-qr"/></svg><span>QR</span>';
    qr.addEventListener("click", () => openQr(site));

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button row-action delete";
    remove.title = `Hapus ${site.label}`;
    remove.innerHTML =
      '<svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg><span>Hapus</span>';
    remove.addEventListener("click", () => openDelete(site));

    actions.append(edit, qr, preview, remove);
    actionCell.append(actions);
    tr.append(siteCell, actionCell);
    rows.append(tr);
  }

  el["site-rows"].replaceChildren(rows);
  const count = state.sites.length;
  el["site-count"].textContent = query
    ? `${visible.length} dari ${count} situs`
    : `${count} situs`;

  if (visible.length === 0) {
    el["list-empty"].hidden = false;
    el["list-empty"].textContent = query
      ? "Tidak ada situs yang cocok."
      : "Belum ada situs. Tambah situs pertama dari tombol di atas.";
  } else {
    el["list-empty"].hidden = true;
  }
}

async function refresh({ quiet = false } = {}) {
  if (!state.repoRoot) return;
  try {
    const data = await api.listSites();
    if (!data.ok) {
      showStatusFromError(data.error);
      return;
    }
    state.rootDomain = data.rootDomain;
    state.branch = data.branch || "";
    state.sites = data.sites || [];
    el["branch-state"].textContent = state.branch ? `Branch ${state.branch}` : "";
    el["add-suffix"].textContent = `.${data.rootDomain}`;
    renderSites();
    if (!quiet) setStatus(`${state.sites.length} situs terdaftar.`);
  } catch (error) {
    showStatusFromError(error.message);
  }
}

async function syncRepo() {
  if (state.busy || !state.repoRoot) return;
  setBusy(true, "Menyinkronkan repo...");
  setLogVisible(true);
  try {
    const result = await api.syncRepo();
    if (!result.ok) {
      showStatusFromError(result.error);
      return;
    }
    await refresh({ quiet: true });
    if (result.updated) setStatus(`Sinkron: ${result.branch} diperbarui.`, "success");
    else setStatus(`Repo sudah terbaru (${result.branch}).`, "success");
  } catch (error) {
    showStatusFromError(error.message);
  } finally {
    setBusy(false);
  }
}

async function pushRepo() {
  if (state.busy || !state.repoRoot) return;
  setBusy(true, "Membuat commit deploy...");
  setLogVisible(true);
  try {
    const result = await api.pushRepo();
    if (!result.ok) {
      showStatusFromError(result.error);
      return;
    }
    if (result.pushed) {
      setStatus(`Deploy dipicu: ${result.file} dipush ke ${result.branch}.`, "success");
    } else {
      setStatus(`Tidak ada commit baru untuk di-push (${result.branch}).`, "success");
    }
  } catch (error) {
    showStatusFromError(error.message);
  } finally {
    setBusy(false);
  }
}

async function chooseRepo() {
  if (state.busy) return;
  const data = await api.chooseRepo();
  if (!data.ok) {
    showStatusFromError(data.error);
    return;
  }
  if (data.cancelled) return;
  applyBootstrap(data);
  if (!data.repoRoot) return;
  if (state.gitIdentity.configured) {
    setStatus("Repo dipilih.", "success");
  } else {
    setStatus(
      `${state.sites.length} situs terdaftar. Identitas git belum diset; atur sebelum commit.`,
      "error"
    );
  }
}

async function previewSite(site) {
  if (state.busy) return;
  const result = await api.previewSite(site.label);
  if (!result.ok) showStatusFromError(result.error);
  else setStatus(`Preview: ${result.url}`);
}

function showFormError(name, message) {
  const box = el[`${name}-error`];
  box.textContent = message || "";
  box.hidden = !message;
}

function labelError(label) {
  if (!label) return "Label wajib diisi.";
  if (label.length > 63) return "Label maksimal 63 karakter.";
  if (!LABEL_RE.test(label)) {
    return "Pakai huruf kecil, angka, atau strip. Jangan awali atau akhiri dengan strip.";
  }
  if (label === "www") return "Label www dipakai untuk redirect ke apex.";
  return "";
}

function gitNameError(name) {
  const value = String(name || "").trim();
  if (!value) return "Nama git wajib diisi.";
  if (value.length > 255) return "Nama git maksimal 255 karakter.";
  if (/[\0\r\n]/.test(value)) return "Nama git mengandung karakter tidak valid.";
  if (value.startsWith("-")) return "Nama git tidak boleh diawali strip.";
  return "";
}

function gitEmailError(email) {
  const value = String(email || "").trim();
  if (!value) return "Email git wajib diisi.";
  if (value.length > 320) return "Email git maksimal 320 karakter.";
  if (/[\0\r\n]/.test(value)) return "Email git mengandung karakter tidak valid.";
  if (value.startsWith("-")) return "Email git tidak boleh diawali strip.";
  if (!/^[^\s@]+@[^\s@]+$/.test(value)) return "Format email git tidak valid.";
  return "";
}

function openGitIdentity() {
  if (state.busy || !state.repoRoot) return;
  if (el["git-dialog"].open) {
    el["git-name"].focus();
    return;
  }
  el["git-form"].reset();
  showFormError("git", "");
  el["git-name"].value = state.gitIdentity.name || "";
  el["git-email"].value = state.gitIdentity.email || "";
  el["git-submit"].disabled = false;
  el["git-dialog"].showModal();
  el["git-name"].focus();
}

async function submitGitIdentity(event) {
  event.preventDefault();
  if (state.busy) return;
  showFormError("git", "");

  const name = el["git-name"].value.trim();
  const email = el["git-email"].value.trim();
  const nameIssue = gitNameError(name);
  const emailIssue = gitEmailError(email);
  if (nameIssue || emailIssue) {
    showFormError("git", nameIssue || emailIssue);
    (nameIssue ? el["git-name"] : el["git-email"]).focus();
    return;
  }

  setBusy(true, "Menyimpan identitas git...");
  try {
    const result = await api.setGitIdentity({ name, email });
    if (!result.ok) {
      showFormError("git", result.error);
      showStatusFromError(result.error);
      return;
    }
    state.gitIdentity = result.identity || { name, email, configured: true };
    renderGitIdentityButton();
    el["git-dialog"].close();
    setStatus("Identitas git disimpan.", "success");
  } catch (error) {
    showFormError("git", error.message);
    showStatusFromError(error.message);
  } finally {
    setBusy(false);
  }
}

function openAdd() {
  if (state.busy || !state.repoRoot) return;
  if (el["add-dialog"].open) {
    el["add-label"].focus();
    return;
  }
  el["add-form"].reset();
  showFormError("add", "");
  el["add-suffix"].textContent = `.${state.rootDomain}`;
  el["add-submit"].disabled = false;
  el["add-dialog"].showModal();
  el["add-label"].focus();
}

async function submitAdd(event) {
  event.preventDefault();
  if (state.busy) return;
  showFormError("add", "");

  const label = el["add-label"].value.trim();
  const repoUrl = el["add-url"].value.trim();
  const error = labelError(label) || (!repoUrl ? "URL repo wajib diisi." : "");
  if (error) {
    showFormError("add", error);
    (labelError(label) ? el["add-label"] : el["add-url"]).focus();
    return;
  }

  if (!state.gitIdentity.configured) {
    showFormError("add", "Identitas git belum diset. Atur dulu.");
    openGitIdentity();
    return;
  }
  setBusy(true, `Menambah situs ${label}...`);
  setLogVisible(true);
  try {
    const result = await api.addSite({ label, repoUrl, branch: "", commit: true, push: true });
    if (!result.ok) {
      showFormError("add", result.error);
      showStatusFromError(result.error);
      return;
    }
    el["add-dialog"].close();
    await refresh({ quiet: true });
    const tail = result.pushed ? " dan di-push" : result.committed ? " dan di-commit" : "; perubahan siap di-commit";
    setStatus(`Situs ${label} ditambahkan${tail}.`, "success");
  } catch (error) {
    showFormError("add", error.message);
    showStatusFromError(error.message);
  } finally {
    setBusy(false);
  }
}

function openDelete(site) {
  if (state.busy) return;
  state.deleteSite = site;
  el["delete-domain"].textContent = site.domain;
  el["delete-path"].textContent = site.path;
  el["delete-url"].textContent = site.url || "belum tercatat";
  el["delete-confirm-label"].textContent = site.label;
  el["delete-confirm"].value = "";
  el["delete-submit"].disabled = true;
  showFormError("delete", "");
  el["delete-dialog"].showModal();
  el["delete-confirm"].focus();
}

function syncDeleteConfirm() {
  const site = state.deleteSite;
  el["delete-submit"].disabled =
    state.busy || !site || el["delete-confirm"].value.trim() !== site.label;
}

async function submitDelete(event) {
  event.preventDefault();
  if (state.busy || !state.deleteSite) return;
  const site = state.deleteSite;
  if (el["delete-confirm"].value.trim() !== site.label) {
    showFormError("delete", `Ketik ${site.label} untuk mengonfirmasi.`);
    return;
  }

  showFormError("delete", "");
  if (!state.gitIdentity.configured) {
    showFormError("delete", "Identitas git belum diset. Atur dulu.");
    openGitIdentity();
    return;
  }
  setBusy(true, `Menghapus situs ${site.label}...`);
  setLogVisible(true);
  try {
    const result = await api.removeSite({ label: site.label, commit: true, push: true });
    if (!result.ok) {
      showFormError("delete", result.error);
      showStatusFromError(result.error);
      return;
    }
    el["delete-dialog"].close();
    state.deleteSite = null;
    await refresh({ quiet: true });
    const tail = result.pushed ? " dan di-push" : result.committed ? " dan di-commit" : "; perubahan siap di-commit";
    const routeNote = result.routeRemoved ? "" : " Route memang sudah tidak ada.";
    setStatus(`Situs ${site.label} dihapus${tail}.${routeNote}`, "success");
  } catch (error) {
    showFormError("delete", error.message);
    showStatusFromError(error.message);
  } finally {
    setBusy(false);
  }
}

function openEdit(site) {
  if (state.busy || !state.repoRoot) return;
  if (el["edit-dialog"].open) {
    el["edit-label"].focus();
    return;
  }
  state.editSite = site;
  el["edit-form"].reset();
  showFormError("edit", "");
  el["edit-label"].value = site.label;
  el["edit-url"].value = site.url || "";
  el["edit-suffix"].textContent = `.${state.rootDomain}`;
  el["edit-submit"].disabled = false;
  el["edit-dialog"].showModal();
  el["edit-label"].focus();
  el["edit-label"].select();
}

async function submitEdit(event) {
  event.preventDefault();
  if (state.busy || !state.editSite) return;
  const site = state.editSite;
  showFormError("edit", "");

  const nextLabel = el["edit-label"].value.trim();
  const repoUrl = el["edit-url"].value.trim();
  const error = labelError(nextLabel) || (!repoUrl ? "URL repo wajib diisi." : "");
  if (error) {
    showFormError("edit", error);
    (labelError(nextLabel) ? el["edit-label"] : el["edit-url"]).focus();
    return;
  }
  if (!state.gitIdentity.configured) {
    showFormError("edit", "Identitas git belum diset. Atur dulu.");
    openGitIdentity();
    return;
  }

  setBusy(true, `Mengubah situs ${site.label}...`);
  setLogVisible(true);
  try {
    const result = await api.editSite({ label: site.label, nextLabel, repoUrl });
    if (!result.ok) {
      showFormError("edit", result.error);
      showStatusFromError(result.error);
      return;
    }
    el["edit-dialog"].close();
    state.editSite = null;
    await refresh({ quiet: true });
    const changed = [];
    if (result.renamed) changed.push("label diganti");
    if (result.urlChanged) changed.push("URL diperbarui");
    const changeNote = changed.length ? ` (${changed.join(", ")})` : "";
    const tail = result.pushed ? " dan di-push" : result.committed ? " dan di-commit" : "; perubahan siap di-commit";
    setStatus(`Situs ${site.label} diubah${changeNote}${tail}.`, "success");
  } catch (error) {
    showFormError("edit", error.message);
    showStatusFromError(error.message);
  } finally {
    setBusy(false);
  }
}

function closeDialog(dialog) {
  if (state.busy && dialog !== el["qr-dialog"]) return;
  dialog.close();
}

function qrFilename(text) {
  if (state.qrSiteLabel) return `qr-${state.qrSiteLabel}`;
  try {
    const parsed = new URL(text);
    if (parsed.hostname) return `qr-${parsed.hostname}`;
  } catch {
    // Non-URL payloads fall back to the generic filename.
  }
  return "qrcode";
}

function renderQrEmpty(message) {
  const note = document.createElement("p");
  note.className = "qr-preview-empty";
  note.textContent = message;
  el["qr-preview"].replaceChildren(note);
  state.qrSvg = "";
  el["qr-save-svg"].disabled = true;
  el["qr-save-png"].disabled = true;
}

function renderQrPreview() {
  const text = el["qr-text"].value.trim();
  const caption = el["qr-caption"].value;
  const shape = el["qr-shape"].value;
  const bgColor = el["qr-bg"].value;
  const heartColor = el["qr-fg"].value;
  const moduleColor = el["qr-module"].value;
  const textColor = el["qr-caption-color"].value;
  showFormError("qr", "");

  if (!text) {
    renderQrEmpty("Masukkan URL atau teks untuk membuat QR Code.");
    return "";
  }

  try {
    const svg = window.qrLove.renderSvg({
      text,
      caption,
      shape,
      bgColor,
      heartColor,
      moduleColor,
      textColor,
    });
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    el["qr-preview"].replaceChildren(document.importNode(parsed.documentElement, true));
    state.qrSvg = svg;
    el["qr-save-svg"].disabled = false;
    el["qr-save-png"].disabled = false;
    return svg;
  } catch (error) {
    renderQrEmpty("QR Code tidak dapat dibuat.");
    showFormError("qr", error.message);
    return "";
  }
}

function openQr(site = null) {
  if (el["qr-dialog"].open) {
    el["qr-text"].focus();
    return;
  }
  state.qrSiteLabel = site?.label || "";
  el["qr-text"].value = site
    ? `https://${site.domain}/`
    : state.rootDomain
      ? `https://${state.rootDomain}/`
      : "";
  if (!el["qr-caption"].value) el["qr-caption"].value = "SCAN ME";
  renderQrPreview();
  el["qr-dialog"].showModal();
  el["qr-text"].focus();
  el["qr-text"].select();
}

function svgToPngDataUrl(svgString, size = 1024) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, size, size);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error("Gagal merender gambar QR PNG."));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
  });
}

async function saveQr(format) {
  const svg = state.qrSvg || renderQrPreview();
  if (!svg) {
    el["qr-text"].focus();
    return;
  }
  showFormError("qr", "");
  const filename = qrFilename(el["qr-text"].value.trim());
  try {
    const payload =
      format === "svg"
        ? { format: "svg", filename, svg }
        : { format: "png", filename, dataUrl: await svgToPngDataUrl(svg, 1024) };
    const result = await api.saveQr(payload);
    if (!result.ok) {
      showFormError("qr", result.error);
      showStatusFromError(result.error);
      return;
    }
    if (!result.cancelled) {
      setStatus(`QR Code disimpan ke ${result.filePath}.`, "success");
    }
  } catch (error) {
    showFormError("qr", error.message);
    showStatusFromError(error.message);
  }
}

function setUpdateButton(label, { disabled = false, tone = "" } = {}) {
  const button = el["update-status"];
  button.hidden = false;
  button.disabled = disabled;
  button.textContent = label;
  if (tone) button.dataset.tone = tone;
  else delete button.dataset.tone;
}

function updateBannerKey(info) {
  return `${info.version || ""}:${info.status}`;
}

function showUpdateBanner(info, { tone = "warning", title = "", message = "" } = {}) {
  const banner = el["update-banner"];
  if (state.updateBannerDismissed === updateBannerKey(info)) {
    banner.hidden = true;
    return;
  }
  banner.dataset.tone = tone;
  el["update-banner-title"].textContent = title;
  el["update-banner-message"].textContent = message;
  el["update-install"].hidden = info.status !== "downloaded";
  el["update-dismiss"].hidden = false;
  banner.hidden = false;
}

function renderUpdate(info) {
  if (!info) return;
  state.update = info;
  const button = el["update-status"];
  clearTimeout(state.updateFlashTimer);
  button.title = "";

  switch (info.status) {
    case "checking":
      el["update-banner"].hidden = true;
      setUpdateButton("Memeriksa pembaruan…", { disabled: true, tone: "busy" });
      break;
    case "available":
      showUpdateBanner(info, {
        title: "Pembaruan tersedia",
        message: `Mengunduh v${info.version}…`,
      });
      setUpdateButton(`Mengunduh v${info.version}…`, { disabled: true, tone: "busy" });
      break;
    case "downloading": {
      const percent = Number.isFinite(info.percent) ? info.percent : 0;
      showUpdateBanner(info, {
        title: "Pembaruan tersedia",
        message: `Mengunduh v${info.version}… ${percent}%`,
      });
      setUpdateButton(`Mengunduh ${percent}%`, { disabled: true, tone: "busy" });
      if (Number.isFinite(info.bytesPerSecond) && info.bytesPerSecond > 0) {
        button.title = `${(info.bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/detik`;
      }
      break;
    }
    case "downloaded":
      showUpdateBanner(info, {
        tone: "success",
        title: "Pembaruan siap",
        message: `v${info.version} siap dipasang. Akan dipasang otomatis saat aplikasi ditutup.`,
      });
      setUpdateButton(`Pasang v${info.version}`, { tone: "success" });
      button.title = info.message || "Restart dan pasang pembaruan.";
      break;
    case "current":
      el["update-banner"].hidden = true;
      setUpdateButton("Versi terbaru", { disabled: true, tone: "success" });
      state.updateFlashTimer = setTimeout(() => {
        if (state.update?.status === "current") button.hidden = true;
      }, 4000);
      break;
    case "error":
      el["update-banner"].hidden = true;
      setUpdateButton("Cek update gagal", { tone: "error" });
      button.title = info.message || "";
      break;
    default:
      el["update-banner"].hidden = true;
      button.hidden = true;
  }
}

async function handleUpdateAction() {
  const info = state.update;
  if (!info) return;
  if (info.status === "downloaded") {
    const result = await api.installUpdate();
    if (!result.ok) {
      showStatusFromError(result.error);
    } else if (result.cancelled) {
      setStatus("Pembaruan ditunda; akan dipasang saat aplikasi ditutup.");
    } else {
      setStatus("Memasang pembaruan…", "busy");
    }
    return;
  }
  if (info.status === "error") {
    const result = await api.checkForUpdates();
    if (!result.ok) showStatusFromError(result.error);
    else setStatus(result.message || "Memeriksa pembaruan…", "busy");
  }
}

function bindEvents() {
  el["choose-repo"].addEventListener("click", chooseRepo);
  el["choose-repo-empty"].addEventListener("click", chooseRepo);
  el.refresh.addEventListener("click", syncRepo);
  el.push.addEventListener("click", pushRepo);
  el["open-add"].addEventListener("click", openAdd);
  el["open-qr"].addEventListener("click", () => openQr());
  el["git-identity"].addEventListener("click", openGitIdentity);
  el["add-form"].addEventListener("submit", submitAdd);
  el["git-form"].addEventListener("submit", submitGitIdentity);
  el["delete-form"].addEventListener("submit", submitDelete);
  el["edit-form"].addEventListener("submit", submitEdit);
  el["qr-form"].addEventListener("submit", (event) => event.preventDefault());
  el["delete-confirm"].addEventListener("input", syncDeleteConfirm);

  el["qr-text"].addEventListener("input", () => {
    state.qrSiteLabel = "";
    renderQrPreview();
  });
  el["qr-caption"].addEventListener("input", renderQrPreview);
  el["qr-shape"].addEventListener("change", renderQrPreview);
  for (const [colorId, hexId] of [
    ["qr-bg", "qr-bg-hex"],
    ["qr-fg", "qr-fg-hex"],
    ["qr-module", "qr-module-hex"],
    ["qr-caption-color", "qr-caption-color-hex"],
  ]) {
    const colorInput = el[colorId];
    const hexInput = el[hexId];
    colorInput.addEventListener("input", () => {
      hexInput.value = colorInput.value;
      renderQrPreview();
    });
    hexInput.addEventListener("input", () => {
      const raw = hexInput.value.trim();
      const normalized = /^[0-9a-fA-F]{6}$/.test(raw) ? `#${raw}` : raw;
      if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
        colorInput.value = normalized.toLowerCase();
        renderQrPreview();
      }
    });
    hexInput.addEventListener("blur", () => {
      hexInput.value = colorInput.value;
    });
  }
  el["qr-save-svg"].addEventListener("click", () => saveQr("svg"));
  el["qr-save-png"].addEventListener("click", () => saveQr("png"));

  for (const id of ["edit-label", "edit-url"]) {
    el[id].addEventListener("input", () => showFormError("edit", ""));
  }

  el["add-label"].addEventListener("input", () => {
    el["add-submit"].disabled = state.busy;
    showFormError("add", "");
  });

  el.search.addEventListener("input", () => {
    state.query = el.search.value;
    renderSites();
  });

  el["log-toggle"].addEventListener("click", () => setLogVisible(!state.logVisible));
  el["log-close"].addEventListener("click", () => setLogVisible(false));
  el["log-clear"].addEventListener("click", () => el["log-output"].replaceChildren());
  el["update-status"].addEventListener("click", handleUpdateAction);
  el["update-install"].addEventListener("click", handleUpdateAction);
  el["update-dismiss"].addEventListener("click", () => {
    if (state.update) state.updateBannerDismissed = updateBannerKey(state.update);
    el["update-banner"].hidden = true;
  });
  el.cancel.addEventListener("click", async () => {
    setStatus("Membatalkan...", "busy");
    await api.cancel();
  });

  for (const button of document.querySelectorAll("[data-close]")) {
    button.addEventListener("click", () => {
      const dialog = document.getElementById(button.dataset.close);
      closeDialog(dialog);
    });
  }

  for (const dialog of [
    el["add-dialog"],
    el["git-dialog"],
    el["delete-dialog"],
    el["edit-dialog"],
    el["qr-dialog"],
  ]) {
    dialog.addEventListener("cancel", (event) => {
      if (state.busy && dialog !== el["qr-dialog"]) event.preventDefault();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      el.search.focus();
      el.search.select();
    }
    if (event.ctrlKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "n") {
      event.preventDefault();
      openAdd();
    }
  });

  api.onLog(appendLog);
  api.onOperationStart(({ kind, label }) => {
    const message =
      kind === "sync"
        ? "Menyinkronkan repo..."
        : kind === "push"
          ? "Push ke origin..."
          : kind === "add"
            ? `Menambah situs ${label}...`
            : kind === "edit"
              ? `Mengubah situs ${label}...`
              : kind === "identity"
                ? "Menyimpan identitas git..."
                : `Menghapus situs ${label}...`;
    setBusy(true, message);
    setLogVisible(true);
  });
  api.onOperationEnd(({ ok, error }) => {
    setBusy(false);
    if (!ok && error) showStatusFromError(error);
  });
}

async function init() {
  cacheElements();

  if (!api) {
    showNoRepo({ message: "Aplikasi harus dijalankan lewat Electron.", gitVersion: "unknown" });
    setStatus("Aplikasi harus dijalankan lewat Electron.", "error");
    return;
  }

  el["add-form"].addEventListener("invalid", (event) => event.preventDefault(), true);
  el["edit-form"].addEventListener("invalid", (event) => event.preventDefault(), true);
  el["qr-form"].addEventListener("invalid", (event) => event.preventDefault(), true);
  bindEvents();

  api.onUpdateState(renderUpdate);
  try {
    renderUpdate(await api.getUpdateState());
  } catch {
    // Status pembaruan bersifat tambahan; kegagalannya tidak menghalangi aplikasi.
  }

  try {
    const data = await api.bootstrap();
    if (data.version) {
      document.title = `Pengelola Situs - ver ${data.version}`;
      el["version-text"].textContent = `v${data.version}`;
      el["version-text"].title = `Versi aplikasi ${data.version}`;
    }
    applyBootstrap(data);
  } catch (error) {
    showStatusFromError(error.message);
  }
}

init();
