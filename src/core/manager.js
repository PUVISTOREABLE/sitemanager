"use strict";

const fs = require("fs/promises");
const path = require("path");
const { createRunner } = require("./runner");
const {
  addRoute,
  detectEol,
  parseRouteBlocks,
  removeRoute,
  routePattern,
} = require("./routes");
const { parseGitmodulesList, labelFromPath, SITES_PREFIX } = require("./gitmodules");
const {
  ValidationError,
  validateBranch,
  validateGitEmail,
  validateGitName,
  validateLabel,
  validateRepoUrl,
} = require("./labels");

class OperationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "OperationError";
    Object.assign(this, details);
  }
}

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Replaces an existing file without O_CREAT. Git for Windows marks a
 * submodule's .git file hidden, and Node's writeFile (O_CREAT|O_TRUNC) fails
 * with EPERM on hidden files there.
 */
async function replaceFile(target, content) {
  let handle;
  try {
    handle = await fs.open(target, "r+");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    handle = await fs.open(target, "w");
  }
  try {
    await handle.truncate(0);
    await handle.writeFile(content, "utf8");
  } finally {
    await handle.close();
  }
}

function cleanOutput(value) {
  return value.trim();
}

function describePushFailure(branch, error) {
  const stderr = (error.stderr || "").trim();
  const text = `${stderr}\n${error.message || ""}`;
  let hint;
  if (/non-fast-forward|fetch first|\[rejected\]|behind its remote/i.test(text)) {
    hint = `Remote punya commit yang belum ada di lokal. Jalankan "git pull --rebase origin ${branch}" lalu push lagi.`;
  } else if (
    /authentication|permission denied|could not read (username|password)|terminal prompts disabled|access denied|403|repository not found/i.test(
      text
    )
  ) {
    hint = "Autentikasi ke remote gagal. Periksa kredensial, SSH key, atau akses repo lalu coba lagi.";
  } else {
    hint = "Periksa koneksi dan akses ke remote lalu coba lagi.";
  }
  return `Push ke origin/${branch} gagal. ${hint}${stderr ? `\n\n${stderr}` : ""}`;
}

/** Replaces only the matched pattern line, preserving order and EOLs. */
function renameRoute(text, label, nextLabel, rootDomain) {
  const oldPattern = routePattern(label, rootDomain);
  const nextPattern = routePattern(nextLabel, rootDomain);
  const { blocks, lines } = parseRouteBlocks(text);
  const matches = blocks.filter((block) => block.pattern === oldPattern);

  if (matches.length > 1) {
    throw new OperationError(
      `Ditemukan ${matches.length} route ${oldPattern}; perbaiki wrangler.toml manual dulu.`
    );
  }
  if (matches.length === 0) {
    return { ...addRoute(text, nextLabel, rootDomain), found: false };
  }

  const block = matches[0];
  if (block.patternLine < 0) {
    throw new OperationError(`Route ${oldPattern} tidak punya baris pattern yang bisa diubah.`);
  }
  const line = lines[block.patternLine];
  const nextLine = line.replace(`"${oldPattern}"`, `"${nextPattern}"`);
  if (nextLine === line) {
    throw new OperationError(`Route ${oldPattern} tidak bisa diubah menjadi ${nextPattern}.`);
  }

  lines[block.patternLine] = nextLine;
  const eol = detectEol(text);
  const trailing = /\r?\n$/.test(text) ? eol : "";
  return { text: `${lines.join(eol)}${trailing}`, pattern: nextPattern, found: true };
}

class SiteManager {
  constructor(repoRoot, { onLog = () => {}, signal } = {}) {
    this.repoRoot = path.resolve(repoRoot);
    this.onLog = onLog;
    this.signal = signal;
    this.run = createRunner({ cwd: this.repoRoot, onLog, signal });
  }

  abs(relative) {
    return path.join(this.repoRoot, ...relative.split("/"));
  }

  async readRootDomain() {
    const source = await fs.readFile(this.abs("src/index.js"), "utf8");
    const match = source.match(/const\s+ROOT_DOMAIN\s*=\s*"([^"]+)"/);
    if (!match) {
      throw new OperationError("ROOT_DOMAIN tidak ditemukan di src/index.js.");
    }
    return match[1];
  }

  async readWrangler() {
    return fs.readFile(this.abs("wrangler.toml"), "utf8");
  }

  async readGitmodules() {
    if (!(await pathExists(this.abs(".gitmodules")))) return [];
    const { stdout } = await this.run(
      "git",
      ["config", "--file", ".gitmodules", "--null", "--list"],
      { quiet: true }
    );
    return parseGitmodulesList(stdout);
  }

  async currentBranch() {
    try {
      const { stdout } = await this.run("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        quiet: true,
      });
      const branch = cleanOutput(stdout);
      return branch === "HEAD" ? "" : branch;
    } catch {
      return "";
    }
  }

  async syncWithRemote(branch, action) {
    try {
      await this.run("git", ["fetch", "--quiet", "origin", branch], { quiet: true });
    } catch {
      // Offline or no remote branch: let the eventual push report the failure.
      return;
    }

    let behind = 0;
    try {
      behind = Number(
        (
          await this.run("git", ["rev-list", "--count", `HEAD..origin/${branch}`], {
            quiet: true,
          })
        ).stdout.trim()
      );
    } catch {
      return;
    }
    if (behind === 0) return;

    this.onLog({
      type: "info",
      text: `Remote origin/${branch} punya ${behind} commit baru; pull otomatis...`,
    });
    try {
      await this.run("git", ["pull", "--rebase", "--autostash", "origin", branch]);
    } catch (error) {
      const detail = `${error.stderr || ""}\n${error.message || ""}`;
      const conflict = /CONFLICT|could not apply|Resolve all conflicts|needs merge/i.test(detail);
      throw new OperationError(
        `Pull otomatis dari origin/${branch} gagal sebelum ${action}. ${error.message}`,
        { cause: error, conflict, repoRoot: this.repoRoot }
      );
    }
  }

  async listSites() {
    const [rootDomain, wrangler, gitmodules, branch] = await Promise.all([
      this.readRootDomain(),
      this.readWrangler(),
      this.readGitmodules(),
      this.currentBranch(),
    ]);
    const { blocks } = parseRouteBlocks(wrangler);
    const patterns = new Set(blocks.map((block) => block.pattern).filter(Boolean));

    const sites = [];
    for (const entry of gitmodules) {
      const label = labelFromPath(entry.sectionPath || entry.path);
      if (!label) continue;
      const sitePath = entry.path || entry.sectionPath;
      const hasIndex = await pathExists(this.abs(`${sitePath}/index.html`));
      const hasRoute = patterns.has(routePattern(label, rootDomain));
      const status = !hasRoute ? "missing-route" : !hasIndex ? "not-checked-out" : "ready";
      sites.push({
        label,
        path: sitePath,
        url: entry.url || "",
        branch: entry.branch || "",
        domain: `${label}.${rootDomain}`,
        status,
      });
    }

    sites.sort((a, b) => a.label.localeCompare(b.label, "en"));
    return { repoRoot: this.repoRoot, rootDomain, branch, sites };
  }

  async assertRepo() {
    for (const file of ["wrangler.toml", "src/index.js", "package.json"]) {
      if (!(await pathExists(this.abs(file)))) {
        throw new OperationError(`Folder ini bukan repo oneworker: ${file} tidak ditemukan.`);
      }
    }
    if (!(await pathExists(this.abs(".git")))) {
      throw new OperationError("Folder ini bukan repositori git.");
    }
  }

  async assertClean(pathsToCheck, extraMessage = "") {
    const existing = [];
    for (const relative of pathsToCheck) {
      if (await pathExists(this.abs(relative))) existing.push(relative);
    }
    if (existing.length === 0) return;
    const { stdout } = await this.run(
      "git",
      ["status", "--porcelain", "--untracked-files=all", "--", ...existing],
      { quiet: true }
    );
    if (cleanOutput(stdout)) {
      const described = existing.map((relative) =>
        relative === "." ? "seluruh repo" : relative
      );
      throw new OperationError(
        `Masih ada perubahan lokal pada ${described.join(", ")}. Commit atau simpan dulu sebelum mengubah situs.${extraMessage ? `\n${extraMessage}` : ""}`
      );
    }
  }

  async assertNoStagedChanges() {
    try {
      await this.run("git", ["diff", "--cached", "--quiet"], { quiet: true });
    } catch (error) {
      if (error.code === 1) {
        throw new OperationError(
          "Ada perubahan yang sudah di-stage sebelum operasi ini. Commit atau batalkan stage dulu."
        );
      }
      throw error;
    }
  }

  async readGitIdentity() {
    const read = async (key) => {
      try {
        const { stdout } = await this.run("git", ["config", "--get", key], { quiet: true });
        return cleanOutput(stdout);
      } catch {
        return "";
      }
    };
    const [name, email] = await Promise.all([read("user.name"), read("user.email")]);
    return { name, email, configured: Boolean(name && email) };
  }

  async setGitIdentity(input = {}) {
    const name = validateGitName(input.name);
    const email = validateGitEmail(input.email);
    await this.run("git", ["config", "--global", "user.name", name], { quiet: true });
    await this.run("git", ["config", "--global", "user.email", email], { quiet: true });
    return this.readGitIdentity();
  }

  async assertCommitIdentity() {
    try {
      await this.run("git", ["var", "GIT_COMMITTER_IDENT"], { quiet: true });
    } catch {
      throw new OperationError(
        "Identitas git belum diset. Jalankan:\n  git config --global user.name \"Nama\"\n  git config --global user.email \"nama@contoh.com\""
      );
    }
  }

  async assertBranchFormat(branch) {
    if (!branch) return;
    try {
      await this.run("git", ["check-ref-format", "--branch", branch], { quiet: true });
    } catch {
      throw new ValidationError(`Nama branch tidak valid: ${branch}`);
    }
  }

  async writeAtomic(relative, content) {
    const target = this.abs(relative);
    const temp = `${target}.site-manager.tmp`;
    await fs.writeFile(temp, content, "utf8");
    await fs.rename(temp, target);
  }

  async sync() {
    await this.assertRepo();
    await this.assertNoStagedChanges();
    await this.assertClean(["."]);

    const branch = await this.currentBranch();
    if (!branch) {
      throw new OperationError(
        "HEAD sedang detached (tidak di branch mana pun). Checkout branch dulu sebelum sinkron."
      );
    }

    const before = (await this.run("git", ["rev-parse", "HEAD"])).stdout.trim();
    const pull = (await this.run("git", ["pull", "--ff-only", "origin", branch])).stdout.trim();
    const submodules = (
      await this.run("git", ["submodule", "update", "--init", "--recursive"])
    ).stdout.trim();
    const after = (await this.run("git", ["rev-parse", "HEAD"])).stdout.trim();

    return { branch, before, after, updated: before !== after, pull, submodules };
  }

  async pushToOrigin() {
    await this.assertRepo();
    await this.assertNoStagedChanges();

    const branch = await this.currentBranch();
    if (!branch) {
      throw new OperationError(
        "HEAD sedang detached (tidak di branch mana pun). Checkout branch dulu sebelum push."
      );
    }
    await this.assertCommitIdentity();
    await this.syncWithRemote(branch, "memicu deploy");

    const stamp = new Date().toISOString();
    const file = "timestamp.txt";
    await fs.writeFile(this.abs(file), `${stamp}\n`, "utf8");
    await this.run("git", ["add", "--", file]);
    await this.run("git", ["commit", "-m", `chore: trigger deploy ${stamp}`]);
    const commit = (
      await this.run("git", ["rev-parse", "HEAD"], { quiet: true })
    ).stdout.trim();

    let result;
    try {
      result = await this.run("git", ["push", "origin", branch]);
    } catch (error) {
      throw new OperationError(
        `Commit ${file} sudah dibuat, tetapi push gagal. ${describePushFailure(branch, error)}`,
        { branch, committed: true, cause: error }
      );
    }

    return {
      branch,
      pushed: true,
      file,
      commit,
      output: cleanOutput(result.stderr || result.stdout),
    };
  }

  async addSite(input = {}) {
    await this.assertRepo();
    const rootDomain = await this.readRootDomain();
    const label = validateLabel(input.label, rootDomain);
    const repoUrl = validateRepoUrl(input.repoUrl);
    const branch = validateBranch(input.branch);
    const commit = input.commit !== false;
    const push = commit && input.push !== false;

    if (!commit && input.push) {
      throw new ValidationError("Push butuh commit. Aktifkan commit dulu.");
    }
    await this.assertBranchFormat(branch);

    if (push) {
      const activeBranch = await this.currentBranch();
      if (!activeBranch) {
        throw new OperationError("HEAD sedang detached; checkout branch dulu sebelum menambah situs.");
      }
      await this.syncWithRemote(activeBranch, `menambah situs ${label}`);
    }

    const sitePath = `${SITES_PREFIX}${label}`;
    const target = this.abs(sitePath);
    const pattern = routePattern(label, rootDomain);
    const wranglerText = await this.readWrangler();
    const { blocks } = parseRouteBlocks(wranglerText);

    if (blocks.some((block) => block.pattern === pattern)) {
      throw new OperationError(`Route ${pattern} sudah ada di wrangler.toml.`);
    }
    const existing = await this.readGitmodules();
    if (existing.some((entry) => (entry.path || entry.sectionPath) === sitePath)) {
      throw new OperationError(`Submodule ${sitePath} sudah terdaftar.`);
    }
    if (await pathExists(target)) {
      throw new OperationError(`Folder ${sitePath} sudah ada.`);
    }

    if (commit) {
      await this.assertNoStagedChanges();
      await this.assertClean([".gitmodules", "wrangler.toml", sitePath]);
      await this.assertCommitIdentity();
    }
    let previousGitmodules = "";
    if (await pathExists(this.abs(".gitmodules"))) {
      previousGitmodules = await fs.readFile(this.abs(".gitmodules"), "utf8");
    }

    const rollback = async () => {
      this.onLog({ type: "info", text: "Mengembalikan perubahan yang belum selesai..." });
      const attempt = async (args) => {
        try {
          await this.run("git", args);
        } catch {
          // Best effort; the original error is more useful.
        }
      };
      await attempt(["submodule", "deinit", "-f", "--", sitePath]);
      await attempt(["rm", "-f", "--", sitePath]);
      await fs.rm(target, { recursive: true, force: true });
      await fs.rm(this.abs(`.git/modules/${sitePath}`), { recursive: true, force: true });
      await this.writeAtomic("wrangler.toml", wranglerText);
      if (previousGitmodules) {
        await this.writeAtomic(".gitmodules", previousGitmodules);
      } else {
        await fs.rm(this.abs(".gitmodules"), { force: true });
      }
      await attempt(["reset", "-q", "--", ".gitmodules", "wrangler.toml", sitePath]);
    };

    let committed = false;
    try {
      const ref = branch ? `refs/heads/${branch}` : "HEAD";
      const { stdout: remoteRefs } = await this.run(
        "git",
        ["ls-remote", repoUrl, ref],
        { quiet: true }
      );
      const firstRef = remoteRefs.split(/\r?\n/).find(Boolean);
      const sha = firstRef ? firstRef.split(/\s+/)[0] : "";
      if (!/^[0-9a-f]{40,64}$/i.test(sha)) {
        throw new OperationError(
          `Tidak bisa membaca commit ${ref} dari ${repoUrl}. Periksa akses repo.`
        );
      }

      await this.run("git", [
        "config",
        "--file",
        ".gitmodules",
        `submodule.${sitePath}.path`,
        sitePath,
      ]);
      await this.run("git", [
        "config",
        "--file",
        ".gitmodules",
        `submodule.${sitePath}.url`,
        repoUrl,
      ]);
      if (branch) {
        await this.run("git", [
          "config",
          "--file",
          ".gitmodules",
          `submodule.${sitePath}.branch`,
          branch,
        ]);
      }
      await this.run("git", [
        "config",
        "--file",
        ".gitmodules",
        `submodule.${sitePath}.update`,
        "none",
      ]);
      await this.run("git", [
        "update-index",
        "--add",
        "--cacheinfo",
        `160000,${sha},${sitePath}`,
      ]);
      await fs.mkdir(target, { recursive: true });

      const nextWrangler = addRoute(wranglerText, label, rootDomain);
      await this.writeAtomic("wrangler.toml", nextWrangler.text);

      await this.run("git", ["add", "-A", "--", ".gitmodules", "wrangler.toml", sitePath]);

      if (commit) {
        await this.run("git", ["commit", "-m", `feat: situs ${label}`]);
        committed = true;
      }
    } catch (error) {
      if (!committed) await rollback();
      throw error;
    }

    let pushed = false;
    if (push) {
      const branchName = await this.currentBranch();
      if (!branchName) {
        throw new OperationError(
          "HEAD sedang detached; commit dibuat tetapi tidak di-push. Checkout branch lalu push manual."
        );
      }
      try {
        await this.run("git", ["push", "origin", branchName]);
        pushed = true;
      } catch (error) {
        throw new OperationError(
          `Commit situs ${label} sudah dibuat, tetapi push gagal. Setelah memperbaiki akses remote:\n  git pull --rebase origin ${branchName}\n  git push origin ${branchName}\n\n${error.message}`,
          { committed: true, cause: error }
        );
      }
    }

    const site = (await this.listSites()).sites.find((item) => item.label === label);
    return { site, committed, pushed };
  }

  async editSite(input = {}) {
    await this.assertRepo();
    const rootDomain = await this.readRootDomain();
    const label = validateLabel(input.label, rootDomain);
    const nextLabel = validateLabel(
      input.nextLabel === undefined || input.nextLabel === null || input.nextLabel === ""
        ? label
        : input.nextLabel,
      rootDomain
    );
    const repoUrl = validateRepoUrl(input.repoUrl);
    const commit = input.commit !== false;
    const push = commit && input.push !== false;

    if (!commit && input.push) {
      throw new ValidationError("Push butuh commit. Aktifkan commit dulu.");
    }

    const sitePath = `${SITES_PREFIX}${label}`;
    const nextPath = `${SITES_PREFIX}${nextLabel}`;

    if (commit) {
      await this.assertNoStagedChanges();
      // Only changes touching the edited site (or the files that record it) block an edit.
      await this.assertClean([".gitmodules", "wrangler.toml", sitePath]);
      await this.assertCommitIdentity();
    }
    if (push) {
      const activeBranch = await this.currentBranch();
      if (!activeBranch) {
        throw new OperationError("HEAD sedang detached; checkout branch dulu sebelum mengubah situs.");
      }
      await this.syncWithRemote(activeBranch, `mengubah situs ${label}`);
    }

    const target = this.abs(sitePath);
    const nextTarget = this.abs(nextPath);
    const pattern = routePattern(label, rootDomain);
    const nextPattern = routePattern(nextLabel, rootDomain);
    const modulesOld = this.abs(`.git/modules/${sitePath}`);
    const modulesNew = this.abs(`.git/modules/${nextPath}`);
    const renamed = nextLabel !== label;

    const gitmodules = await this.readGitmodules();
    const entry = gitmodules.find((item) => (item.path || item.sectionPath) === sitePath);
    if (!entry) {
      throw new OperationError(
        `Situs ${label} tidak ditemukan di .gitmodules (${sitePath}).`
      );
    }
    const sectionPath = entry.sectionPath || entry.path;
    const urlChanged = (entry.url || "") !== repoUrl;

    if (!renamed && !urlChanged) {
      const site = (await this.listSites()).sites.find((item) => item.label === label);
      return { site, committed: false, pushed: false, renamed: false, urlChanged: false };
    }

    const wranglerText = await this.readWrangler();
    const { blocks } = parseRouteBlocks(wranglerText);
    const routeMatches = blocks.filter((block) => block.pattern === pattern);

    if (routeMatches.length > 1) {
      throw new OperationError(
        `Ditemukan ${routeMatches.length} route ${pattern}; perbaiki wrangler.toml manual dulu.`
      );
    }

    if (renamed) {
      if (blocks.some((block) => block.pattern === nextPattern)) {
        throw new OperationError(`Route ${nextPattern} sudah ada di wrangler.toml.`);
      }
      if (gitmodules.some((item) => (item.path || item.sectionPath) === nextPath)) {
        throw new OperationError(`Submodule ${nextPath} sudah terdaftar.`);
      }
      if (await pathExists(nextTarget)) {
        throw new OperationError(`Folder ${nextPath} sudah ada.`);
      }
      if (await pathExists(modulesNew)) {
        throw new OperationError(`Folder git ${modulesNew} sudah ada; hapus dulu sebelum rename.`);
      }
      if (!(await pathExists(target))) {
        throw new OperationError(
          `Folder ${sitePath} tidak ada; sinkronkan submodule sebelum rename.`
        );
      }
    }

    let previousGitmodules = null;
    if (await pathExists(this.abs(".gitmodules"))) {
      previousGitmodules = await fs.readFile(this.abs(".gitmodules"), "utf8");
    }
    let previousGitdir = null;
    if (renamed && (await pathExists(path.join(target, ".git")))) {
      previousGitdir = await fs.readFile(path.join(target, ".git"), "utf8");
    }
    let previousSubmoduleSha = "";
    let previousSubmoduleBranch = "";
    let previousSubmoduleDirty = false;
    if (await pathExists(path.join(target, ".git"))) {
      try {
        previousSubmoduleSha = (
          await this.run("git", ["rev-parse", "HEAD"], { cwd: target, quiet: true })
        ).stdout.trim();
        previousSubmoduleBranch = (
          await this.run("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
            cwd: target,
            quiet: true,
          })
        ).stdout.trim();
        if (previousSubmoduleBranch === "HEAD") previousSubmoduleBranch = "";
        const subStatus = await this.run(
          "git",
          ["status", "--porcelain", "--untracked-files=all"],
          { cwd: target, quiet: true }
        );
        previousSubmoduleDirty = Boolean(cleanOutput(subStatus.stdout));
      } catch {
        previousSubmoduleSha = "";
        previousSubmoduleBranch = "";
      }
    }

    let committed = false;
    let modulesMoved = false;

    const rollback = async () => {
      this.onLog({ type: "info", text: "Mengembalikan perubahan yang belum selesai..." });
      const attempt = async (args) => {
        try {
          await this.run("git", args);
        } catch {
          // Best effort; the original error is more useful.
        }
      };

      const resetPaths = [".gitmodules", "wrangler.toml", sitePath];
      if (renamed) resetPaths.push(nextPath);
      await attempt(["reset", "-q", "--", ...resetPaths]);
      if (renamed) {
        if ((await pathExists(nextTarget)) && !(await pathExists(target))) {
          await fs.rename(nextTarget, target).catch(() => {});
        }
        if (modulesMoved) {
          await fs
            .mkdir(path.dirname(modulesOld), { recursive: true })
            .then(() => fs.rename(modulesNew, modulesOld))
            .catch(() => {});
        }
        if (previousGitdir !== null) {
          await replaceFile(path.join(target, ".git"), previousGitdir).catch(() => {});
        }
        const moduleConfig = path.join(
          (await pathExists(modulesOld)) ? modulesOld : modulesNew,
          "config"
        );
        if (await pathExists(moduleConfig)) {
          const worktree = path
            .relative(path.dirname(moduleConfig), target)
            .split(path.sep)
            .join("/");
          await attempt(["config", "--file", moduleConfig, "core.worktree", worktree]);
        }
      }
      if (
        previousSubmoduleSha &&
        !previousSubmoduleDirty &&
        (await pathExists(path.join(target, ".git")))
      ) {
        const attemptIn = async (args) => {
          try {
            await this.run("git", args, { cwd: target, quiet: true });
          } catch {
            // Best effort; the original error is more useful.
          }
        };
        if (previousSubmoduleBranch) {
          await attemptIn(["checkout", "-q", previousSubmoduleBranch]);
        }
        await attemptIn(["reset", "--hard", "-q", previousSubmoduleSha]);
      }
      await this.writeAtomic("wrangler.toml", wranglerText);
      if (previousGitmodules !== null) {
        await this.writeAtomic(".gitmodules", previousGitmodules);
      } else {
        await fs.rm(this.abs(".gitmodules"), { force: true });
      }
      await attempt(["reset", "-q", "--", ...resetPaths]);
      await attempt(["submodule", "sync", "--recursive"]);
    };

    try {
      if (renamed) {
        await this.run("git", ["mv", "--", sitePath, nextPath]);

        if (await pathExists(modulesOld)) {
          await fs.mkdir(path.dirname(modulesNew), { recursive: true });
          await fs.rename(modulesOld, modulesNew);
          modulesMoved = true;
        }

        if (previousGitdir !== null) {
          const relative = path.relative(nextTarget, modulesNew).split(path.sep).join("/");
          await replaceFile(path.join(nextTarget, ".git"), `gitdir: ${relative}\n`);
        }

        await this.run("git", [
          "config",
          "--file",
          ".gitmodules",
          "--rename-section",
          `submodule.${sectionPath}`,
          `submodule.${nextPath}`,
        ]);
        await this.run("git", [
          "config",
          "--file",
          ".gitmodules",
          `submodule.${nextPath}.path`,
          nextPath,
        ]);
        await this.run("git", [
          "config",
          "--file",
          ".gitmodules",
          `submodule.${nextPath}.update`,
          "none",
        ]);
        try {
          await this.run(
            "git",
            ["config", "--remove-section", `submodule.${sectionPath}`],
            { quiet: true }
          );
        } catch {
          // Old subsection may already be absent.
        }
      }

      if (urlChanged) {
        await this.run("git", [
          "config",
          "--file",
          ".gitmodules",
          `submodule.${nextPath}.url`,
          repoUrl,
        ]);
      }

      await this.run("git", ["submodule", "sync", "--recursive"]);
      await this.run("git", ["submodule", "update", "--init", "--recursive"]);

      const activePath = renamed ? nextPath : sitePath;
      const activeTarget = this.abs(activePath);
      if (
        urlChanged &&
        (await pathExists(path.join(activeTarget, ".git"))) &&
        !(await pathExists(path.join(activeTarget, "index.html")))
      ) {
        throw new OperationError(
          `${repoUrl} tidak punya index.html di root. Repo situs harus punya index.html.`
        );
      }

      if (renamed) {
        const nextWrangler = renameRoute(wranglerText, label, nextLabel, rootDomain);
        await this.writeAtomic("wrangler.toml", nextWrangler.text);
      }

      const stagePaths = [".gitmodules", "wrangler.toml", renamed ? nextPath : sitePath];
      await this.run("git", ["add", "-A", "--", ...stagePaths]);

      if (commit) {
        await this.run("git", ["commit", "-m", `chore: ubah situs ${nextLabel}`]);
        committed = true;
      }
    } catch (error) {
      if (!committed) await rollback();
      throw error;
    }

    let pushed = false;
    if (push) {
      const branchName = await this.currentBranch();
      if (!branchName) {
        throw new OperationError(
          "HEAD sedang detached; commit dibuat tetapi tidak di-push. Checkout branch lalu push manual."
        );
      }
      try {
        await this.run("git", ["push", "origin", branchName]);
        pushed = true;
      } catch (error) {
        throw new OperationError(
          `Perubahan situs ${nextLabel} sudah di-commit, tetapi push gagal. Setelah memperbaiki akses remote:\n  git pull --rebase origin ${branchName}\n  git push origin ${branchName}\n\n${error.message}`,
          { committed: true, cause: error }
        );
      }
    }

    const site = (await this.listSites()).sites.find((item) => item.label === nextLabel);
    return { site, committed, pushed, renamed, urlChanged };
  }

  async removeSite(input = {}) {
    await this.assertRepo();
    const rootDomain = await this.readRootDomain();
    const label = validateLabel(input.label, rootDomain);
    const commit = input.commit !== false;
    const push = commit && input.push !== false;

    if (!commit && input.push) {
      throw new ValidationError("Push butuh commit. Aktifkan commit dulu.");
    }

    const sitePath = `${SITES_PREFIX}${label}`;
    const target = this.abs(sitePath);
    const pattern = routePattern(label, rootDomain);

    if (push) {
      const activeBranch = await this.currentBranch();
      if (!activeBranch) {
        throw new OperationError("HEAD sedang detached; checkout branch dulu sebelum menghapus situs.");
      }
      await this.syncWithRemote(activeBranch, `menghapus situs ${label}`);
    }

    const wranglerText = await this.readWrangler();
    const { blocks } = parseRouteBlocks(wranglerText);
    const routeMatches = blocks.filter((block) => block.pattern === pattern);

    if (routeMatches.length > 1) {
      throw new OperationError(
        `Ditemukan ${routeMatches.length} route ${pattern}; perbaiki wrangler.toml manual dulu.`
      );
    }

    const gitmodules = await this.readGitmodules();
    const registered = gitmodules.some(
      (entry) => (entry.path || entry.sectionPath) === sitePath
    );
    if (!registered && !(await pathExists(target))) {
      throw new OperationError(`Situs ${label} tidak ditemukan di .gitmodules maupun folder.`);
    }

    if (commit) {
      await this.assertNoStagedChanges();
      await this.assertClean([".gitmodules", "wrangler.toml", sitePath]);
    }
    if (await pathExists(path.join(target, ".git"))) {
      const { stdout } = await this.run(
        "git",
        ["status", "--porcelain", "--untracked-files=all"],
        { cwd: target, quiet: true }
      );
      if (cleanOutput(stdout)) {
        throw new OperationError(
          `Submodule ${sitePath} masih punya perubahan lokal. Commit atau hapus perubahannya dulu.`
        );
      }
    }
    if (commit) await this.assertCommitIdentity();

    const removed = removeRoute(wranglerText, label, rootDomain);
    if (!removed.removed) {
      this.onLog({ type: "info", text: `Route ${pattern} tidak ada; hanya submodule yang dihapus.` });
    }

    await this.run("git", ["submodule", "deinit", "-f", "--", sitePath]).catch((error) => {
      this.onLog({ type: "info", text: `deinit dilewati: ${error.message.split("\n")[0]}` });
    });

    const tracked = await this.run("git", ["ls-files", "--error-unmatch", "--", sitePath])
      .then(() => true)
      .catch(() => false);

    if (tracked) {
      await this.run("git", ["rm", "-f", "--", sitePath]);
    } else {
      await fs.rm(target, { recursive: true, force: true });
    }
    await fs.rm(this.abs(`.git/modules/${sitePath}`), { recursive: true, force: true });

    const stillRegistered = (await this.readGitmodules()).some(
      (entry) => (entry.path || entry.sectionPath) === sitePath
    );
    if (stillRegistered) {
      await this.run("git", [
        "config",
        "--file",
        ".gitmodules",
        "--remove-section",
        `submodule.${sitePath}`,
      ]);
    }

    if (removed.removed) await this.writeAtomic("wrangler.toml", removed.text);
    const stagePaths = ["wrangler.toml"];
    if (await pathExists(this.abs(".gitmodules"))) stagePaths.push(".gitmodules");
    await this.run("git", ["add", "-A", "--", ...stagePaths]);

    let committed = false;
    if (commit) {
      await this.run("git", ["commit", "-m", `chore: hapus situs ${label}`]);
      committed = true;
    }

    let pushed = false;
    if (push) {
      const branchName = await this.currentBranch();
      if (!branchName) {
        throw new OperationError(
          "HEAD sedang detached; commit dibuat tetapi tidak di-push. Checkout branch lalu push manual."
        );
      }
      try {
        await this.run("git", ["push", "origin", branchName]);
        pushed = true;
      } catch (error) {
        throw new OperationError(
          `Penghapusan situs ${label} sudah di-commit, tetapi push gagal. Setelah memperbaiki akses remote:\n  git pull --rebase origin ${branchName}\n  git push origin ${branchName}\n\n${error.message}`,
          { committed: true, cause: error }
        );
      }
    }

    return { label, committed, pushed, routeRemoved: removed.removed };
  }
}

module.exports = { OperationError, SiteManager };
