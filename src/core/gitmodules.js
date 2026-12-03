"use strict";

const SITES_PREFIX = "public/sites/";

/** Parses `git config --file .gitmodules --null --list` output. */
function parseGitmodulesList(stdout) {
  const entries = new Map();

  for (const record of stdout.split("\0")) {
    if (!record) continue;
    const newline = record.indexOf("\n");
    if (newline === -1) continue;
    const key = record.slice(0, newline);
    const value = record.slice(newline + 1);
    if (!key.startsWith("submodule.")) continue;

    const lastDot = key.lastIndexOf(".");
    if (lastDot === -1) continue;
    const sectionPath = key.slice("submodule.".length, lastDot);
    const field = key.slice(lastDot + 1);
    if (!["path", "url", "branch", "update"].includes(field)) continue;

    const entry = entries.get(sectionPath) || { sectionPath };
    entry[field] = value;
    entries.set(sectionPath, entry);
  }

  return [...entries.values()];
}

function labelFromPath(sectionPath) {
  if (typeof sectionPath !== "string" || !sectionPath.startsWith(SITES_PREFIX)) return null;
  const label = sectionPath.slice(SITES_PREFIX.length);
  if (!label || label.includes("/")) return null;
  return label;
}

module.exports = { SITES_PREFIX, labelFromPath, parseGitmodulesList };
