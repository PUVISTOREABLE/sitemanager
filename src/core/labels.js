"use strict";

// Mirrors LABEL_RE in src/index.js: one DNS label, max 63 characters.
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

function validateLabel(label, rootDomain) {
  if (typeof label !== "string") throw new ValidationError("Label wajib diisi.");
  const value = label.trim();
  if (!value) throw new ValidationError("Label wajib diisi.");
  if (value.length > 63) {
    throw new ValidationError("Label maksimal 63 karakter.");
  }
  if (!LABEL_RE.test(value)) {
    throw new ValidationError(
      "Label hanya boleh huruf kecil, angka, atau strip; tidak diawali/diakhiri strip."
    );
  }
  if (value === "www") {
    throw new ValidationError("Label www dipakai untuk redirect ke apex.");
  }
  if (rootDomain && value === rootDomain) {
    throw new ValidationError("Label tidak boleh sama dengan domain utama.");
  }
  return value;
}

function validateRepoUrl(value) {
  if (typeof value !== "string") throw new ValidationError("URL repo wajib diisi.");
  const url = value.trim();
  if (!url) throw new ValidationError("URL repo wajib diisi.");
  if (url.length > 2048) throw new ValidationError("URL repo terlalu panjang.");
  if (/[\0\r\n]/.test(url)) throw new ValidationError("URL repo mengandung karakter tidak valid.");
  if (url.startsWith("-")) throw new ValidationError("URL repo tidak boleh diawali strip.");
  return url;
}

function validateGitName(value) {
  if (typeof value !== "string") throw new ValidationError("Nama git wajib diisi.");
  const name = value.trim();
  if (!name) throw new ValidationError("Nama git wajib diisi.");
  if (name.length > 255) throw new ValidationError("Nama git maksimal 255 karakter.");
  if (/[\0\r\n]/.test(name)) throw new ValidationError("Nama git mengandung karakter tidak valid.");
  if (name.startsWith("-")) throw new ValidationError("Nama git tidak boleh diawali strip.");
  return name;
}

function validateGitEmail(value) {
  if (typeof value !== "string") throw new ValidationError("Email git wajib diisi.");
  const email = value.trim();
  if (!email) throw new ValidationError("Email git wajib diisi.");
  if (email.length > 320) throw new ValidationError("Email git maksimal 320 karakter.");
  if (/[\0\r\n]/.test(email)) throw new ValidationError("Email git mengandung karakter tidak valid.");
  if (email.startsWith("-")) throw new ValidationError("Email git tidak boleh diawali strip.");
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
    throw new ValidationError("Format email git tidak valid.");
  }
  return email;
}

function validateBranch(value) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ValidationError("Branch tidak valid.");
  const branch = value.trim();
  if (!branch) return "";
  if (branch.length > 255) throw new ValidationError("Nama branch terlalu panjang.");
  if (branch.startsWith("-")) throw new ValidationError("Nama branch tidak boleh diawali strip.");
  if (/[\0\s~^:?*[\\]/.test(branch) || branch.includes("..") || branch.endsWith("/") || branch.endsWith(".")) {
    throw new ValidationError("Nama branch mengandung karakter yang tidak diizinkan git.");
  }
  return branch;
}

module.exports = {
  LABEL_RE,
  ValidationError,
  validateLabel,
  validateRepoUrl,
  validateBranch,
  validateGitName,
  validateGitEmail,
};
