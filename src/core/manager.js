"use strict";

const fs = require("fs/promises");
const path = require("path");
const { createRunner } = require("./runner");
const { addRoute, parseRouteBlocks, removeRoute, routePattern } = require("./routes");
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

function cleanOutput(value) {
  return value.trim();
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
      throw new OperationError(
        `Masih ada perubahan lokal pada ${existing.join(", ")}. Commit atau simpan dulu sebelum mengubah situs.${extraMessage ? `\n${extraMessage}` : ""}`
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
      const addArgs = ["submodule", "add"];
      if (branch) addArgs.push("-b", branch);
      addArgs.push("--", repoUrl, sitePath);
      await this.run("git", addArgs);

      await this.run("git", [
        "config",
        "--file",
        ".gitmodules",
        `submodule.${sitePath}.update`,
        "none",
      ]);

      if (!(await pathExists(path.join(target, "index.html")))) {
        throw new OperationError(
          `${repoUrl} tidak punya index.html di root. Repo situs harus punya index.html.`
        );
      }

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
