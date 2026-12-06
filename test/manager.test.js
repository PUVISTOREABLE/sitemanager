"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SiteManager } = require("../src/core/manager");
const { validateGitEmail, validateGitName } = require("../src/core/labels");

const DOMAIN = "puvistoreable.web.id";

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function makeSiteSource(base, name) {
  const dir = path.join(base, `source-${name}`);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(dir, "index.html"), `<!doctype html><title>${name}</title>`);
  git(dir, ["add", "."]);
  git(dir, ["commit", "-qm", "init"]);
  return dir;
}

function makeFixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "site-manager-"));
  const root = path.join(base, "repo");
  fs.mkdirSync(root, { recursive: true });
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.name", "Test"]);
  git(root, ["config", "user.email", "test@example.com"]);

  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.mkdirSync(path.join(root, "public", "sites"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "src", "index.js"),
    `const ROOT_DOMAIN = "${DOMAIN}";\n`
  );
  fs.writeFileSync(path.join(root, "package.json"), '{"name":"fixture"}\n');
  fs.writeFileSync(
    path.join(root, "wrangler.toml"),
    `name = "oneworker"\nmain = "src/index.js"\n\n[[routes]]\npattern = "existing.${DOMAIN}/*"\nzone_name = "${DOMAIN}"\n`
  );
  fs.writeFileSync(path.join(root, "public", "sites", ".keep"), "");
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", "init"]);

  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, root };
}

function logs() {
  const lines = [];
  return {
    lines,
    onLog: (entry) => lines.push(entry),
  };
}

function allowFileProtocol(t) {
  const previous = process.env.GIT_ALLOW_PROTOCOL;
  process.env.GIT_ALLOW_PROTOCOL = previous ? `${previous}:file` : "file";
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
    else process.env.GIT_ALLOW_PROTOCOL = previous;
  });
}

function initRepo(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["config", "user.email", "test@example.com"]);
}

function writeWorkerFiles(root) {
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.mkdirSync(path.join(root, "public", "sites"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "src", "index.js"),
    `const ROOT_DOMAIN = "${DOMAIN}";\n`
  );
  fs.writeFileSync(path.join(root, "package.json"), '{"name":"fixture"}\n');
  fs.writeFileSync(
    path.join(root, "wrangler.toml"),
    `name = "oneworker"\nmain = "src/index.js"\n\n[[routes]]\npattern = "existing.${DOMAIN}/*"\nzone_name = "${DOMAIN}"\n`
  );
  fs.writeFileSync(path.join(root, "public", "sites", ".keep"), "");
  fs.writeFileSync(path.join(root, "README.md"), "versi satu\n");
}

function makeRemoteFixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "site-manager-sync-"));
  const origin = path.join(base, "origin.git");
  git(base, ["init", "-q", "--bare", "origin.git"]);

  const seed = path.join(base, "seed");
  initRepo(seed);
  writeWorkerFiles(seed);
  git(seed, ["add", "."]);
  git(seed, ["commit", "-qm", "init"]);
  git(seed, ["remote", "add", "origin", origin]);
  git(seed, ["push", "-q", "-u", "origin", "main"]);
  git(origin, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  const root = path.join(base, "repo");
  git(base, ["clone", "-q", origin, "repo"]);
  git(root, ["config", "user.name", "Test"]);
  git(root, ["config", "user.email", "test@example.com"]);

  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, origin, root };
}

function clonePeer(base, origin) {
  const peer = path.join(base, "peer");
  git(base, ["clone", "-q", origin, "peer"]);
  git(peer, ["config", "user.name", "Test"]);
  git(peer, ["config", "user.email", "test@example.com"]);
  return peer;
}

test("tambah dan hapus dua situs tidak saling menimpa", async (t) => {
  const previous = process.env.GIT_ALLOW_PROTOCOL;
  process.env.GIT_ALLOW_PROTOCOL = previous ? `${previous}:file` : "file";
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
    else process.env.GIT_ALLOW_PROTOCOL = previous;
  });

  const { base, root } = makeFixture(t);
  const kopi = makeSiteSource(base, "kopi");
  const myKopi = makeSiteSource(base, "my-kopi");
  const logger = logs();
  const manager = new SiteManager(root, { onLog: logger.onLog });

  await manager.addSite({
    label: "kopi",
    repoUrl: kopi,
    branch: "main",
    commit: false,
    push: false,
  });
  await manager.addSite({
    label: "my-kopi",
    repoUrl: myKopi,
    branch: "main",
    commit: false,
    push: false,
  });

  let data = await manager.listSites();
  assert.deepEqual(
    data.sites.map((site) => site.label),
    ["kopi", "my-kopi"]
  );
  assert.equal(data.sites.every((site) => site.status === "not-checked-out"), true);

  const wrangler = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
  assert.match(wrangler, /pattern = "kopi\.puvistoreable\.web\.id\/\*"/);
  assert.match(wrangler, /pattern = "my-kopi\.puvistoreable\.web\.id\/\*"/);

  const result = await manager.removeSite({ label: "kopi", commit: false, push: false });
  assert.equal(result.routeRemoved, true);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kopi")), false);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "my-kopi", "index.html")), false);

  data = await manager.listSites();
  assert.deepEqual(
    data.sites.map((site) => site.label),
    ["my-kopi"]
  );
  const after = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
  assert.doesNotMatch(after, /pattern = "kopi\.puvistoreable\.web\.id\/\*"/);
  assert.match(after, /pattern = "my-kopi\.puvistoreable\.web\.id\/\*"/);
});

test("commit pesan tambah dan hapus, working tree bersih", async (t) => {
  const previous = process.env.GIT_ALLOW_PROTOCOL;
  process.env.GIT_ALLOW_PROTOCOL = previous ? `${previous}:file` : "file";
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
    else process.env.GIT_ALLOW_PROTOCOL = previous;
  });

  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const logger = logs();
  const manager = new SiteManager(root, { onLog: logger.onLog });

  const added = await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  assert.equal(added.committed, true);
  assert.equal(added.pushed, false);
  assert.equal(git(root, ["log", "-1", "--pretty=%s"]), "feat: situs kopi");
  assert.equal(git(root, ["status", "--porcelain"]), "");
  assert.match(fs.readFileSync(path.join(root, ".gitmodules"), "utf8"), /update = none/);

  const removed = await manager.removeSite({
    label: "kopi",
    commit: true,
    push: false,
  });
  assert.equal(removed.committed, true);
  assert.equal(git(root, ["log", "-1", "--pretty=%s"]), "chore: hapus situs kopi");
  assert.equal(git(root, ["status", "--porcelain"]), "");
  assert.doesNotMatch(fs.readFileSync(path.join(root, ".gitmodules"), "utf8"), /kopi/);
});

test("push gagal tidak membuang commit", async (t) => {
  const previous = process.env.GIT_ALLOW_PROTOCOL;
  process.env.GIT_ALLOW_PROTOCOL = previous ? `${previous}:file` : "file";
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
    else process.env.GIT_ALLOW_PROTOCOL = previous;
  });

  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const manager = new SiteManager(root);

  await assert.rejects(
    manager.addSite({
      label: "kopi",
      repoUrl: source,
      branch: "main",
      commit: true,
      push: true,
    }),
    /push gagal/
  );
  assert.equal(git(root, ["log", "-1", "--pretty=%s"]), "feat: situs kopi");
  assert.match(git(root, ["ls-files", "-s", "public/sites/kopi"]), /^160000 /);
});

test("commit menolak file yang masih kotor", async (t) => {
  const previous = process.env.GIT_ALLOW_PROTOCOL;
  process.env.GIT_ALLOW_PROTOCOL = previous ? `${previous}:file` : "file";
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
    else process.env.GIT_ALLOW_PROTOCOL = previous;
  });

  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  fs.appendFileSync(path.join(root, "wrangler.toml"), "\n# catatan lokal\n");
  const manager = new SiteManager(root);

  await assert.rejects(
    manager.addSite({
      label: "kopi",
      repoUrl: source,
      branch: "main",
      commit: true,
      push: false,
    }),
    /perubahan lokal/
  );
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kopi")), false);
  assert.doesNotMatch(
    fs.readFileSync(path.join(root, "wrangler.toml"), "utf8"),
    /kopi\.puvistoreable/
  );
});

test("hapus folder biasa tanpa .gitmodules", async (t) => {
  const { root } = makeFixture(t);
  const manual = path.join(root, "public", "sites", "manual");
  fs.mkdirSync(manual);
  fs.writeFileSync(path.join(manual, "index.html"), "<!doctype html><title>Manual</title>");
  const manager = new SiteManager(root);

  const result = await manager.removeSite({ label: "manual", commit: false, push: false });
  assert.equal(result.routeRemoved, false);
  assert.equal(fs.existsSync(manual), false);
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("tambah situs tidak clone isi submodule", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = path.join(base, "source-empty");
  fs.mkdirSync(source, { recursive: true });
  git(source, ["init", "-q", "-b", "main"]);
  git(source, ["config", "user.name", "Test"]);
  git(source, ["config", "user.email", "test@example.com"]);
  fs.writeFileSync(path.join(source, "readme.md"), "kosong\n");
  git(source, ["add", "."]);
  git(source, ["commit", "-qm", "init"]);

  const manager = new SiteManager(root);
  const result = await manager.addSite({
    label: "kosong",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });

  assert.equal(result.committed, true);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kosong")), true);
  assert.equal(
    fs.existsSync(path.join(root, "public", "sites", "kosong", "index.html")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(root, ".git", "modules", "public", "sites", "kosong")),
    false
  );
  assert.match(git(root, ["ls-files", "-s", "public/sites/kosong"]), /^160000 /);
  assert.match(fs.readFileSync(path.join(root, ".gitmodules"), "utf8"), /public\/sites\/kosong/);
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("sync menarik commit baru dari origin", async (t) => {
  allowFileProtocol(t);
  const { base, origin, root } = makeRemoteFixture(t);
  const manager = new SiteManager(root);
  const peer = clonePeer(base, origin);

  fs.writeFileSync(path.join(peer, "README.md"), "versi dua\n");
  git(peer, ["add", "README.md"]);
  git(peer, ["commit", "-qm", "ubah"]);
  git(peer, ["push", "-q", "origin", "main"]);

  const result = await manager.sync();
  assert.equal(result.updated, true);
  assert.equal(result.branch, "main");
  assert.notEqual(result.before, result.after);
  assert.equal(fs.readFileSync(path.join(root, "README.md"), "utf8"), "versi dua\n");
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("sync menolak working tree kotor", async (t) => {
  allowFileProtocol(t);
  const { root } = makeRemoteFixture(t);
  const manager = new SiteManager(root);
  fs.appendFileSync(path.join(root, "README.md"), "perubahan lokal\n");

  await assert.rejects(manager.sync(), /perubahan lokal/);
});

test("sync menolak HEAD detached", async (t) => {
  allowFileProtocol(t);
  const { root } = makeRemoteFixture(t);
  const manager = new SiteManager(root);
  git(root, ["checkout", "-q", "--detach"]);

  await assert.rejects(manager.sync(), /detached/);
});

test("edit URL saja memperbarui .gitmodules dan commit", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const nextSource = makeSiteSource(base, "kopi-baru");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  assert.match(fs.readFileSync(path.join(root, ".gitmodules"), "utf8"), /[\\/]source-kopi$/m);

  const result = await manager.editSite({
    label: "kopi",
    repoUrl: nextSource,
    commit: true,
    push: false,
  });

  assert.equal(result.renamed, false);
  assert.equal(result.urlChanged, true);
  assert.equal(result.committed, true);
  assert.equal(result.pushed, false);
  assert.equal(result.site.label, "kopi");

  const gitmodules = fs.readFileSync(path.join(root, ".gitmodules"), "utf8");
  assert.match(gitmodules, /[\\/]source-kopi-baru$/m);
  assert.doesNotMatch(gitmodules, /[\\/]source-kopi$/m);
  assert.equal(git(root, ["log", "-1", "--pretty=%s"]), "chore: ubah situs kopi");
  assert.equal(git(root, ["status", "--porcelain"]), "");
  assert.equal(
    fs.existsSync(path.join(root, "public", "sites", "kopi", "index.html")),
    false
  );
});

test("edit rename memindahkan folder, route, dan submodule tetap bisa dipakai", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const nextSource = makeSiteSource(base, "teh-baru");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });

  const result = await manager.editSite({
    label: "kopi",
    nextLabel: "teh",
    repoUrl: nextSource,
    commit: true,
    push: false,
  });

  assert.equal(result.renamed, true);
  assert.equal(result.urlChanged, true);
  assert.equal(result.committed, true);
  assert.equal(result.site.label, "teh");
  assert.equal(result.site.path, "public/sites/teh");
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kopi")), false);
  assert.equal(
    fs.existsSync(path.join(root, "public", "sites", "teh", "index.html")),
    false
  );

  const gitmodules = fs.readFileSync(path.join(root, ".gitmodules"), "utf8");
  assert.match(gitmodules, /\[submodule "public\/sites\/teh"\]/);
  assert.match(gitmodules, /path = public\/sites\/teh/);
  assert.match(gitmodules, /[\\/]source-teh-baru$/m);
  assert.doesNotMatch(gitmodules, /public\/sites\/kopi/);

  const wrangler = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
  assert.match(wrangler, /pattern = "teh\.puvistoreable\.web\.id\/\*"/);
  assert.doesNotMatch(wrangler, /pattern = "kopi\.puvistoreable\.web\.id\/\*"/);

  assert.doesNotThrow(() => git(root, ["submodule", "status"]));
  assert.match(git(root, ["submodule", "status"]), / public\/sites\/teh(?: |$)/m);
  assert.equal(
    fs.existsSync(path.join(root, ".git", "modules", "public", "sites", "teh")),
    false
  );
  assert.equal(
    fs.existsSync(path.join(root, ".git", "modules", "public", "sites", "kopi")),
    false
  );
  assert.equal(git(root, ["log", "-1", "--pretty=%s"]), "chore: ubah situs teh");
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("edit rename tetap jalan saat submodule belum checkout", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  git(root, ["submodule", "deinit", "-f", "--", "public/sites/kopi"]);
  assert.equal(
    fs.existsSync(path.join(root, "public", "sites", "kopi", "index.html")),
    false
  );

  const result = await manager.editSite({
    label: "kopi",
    nextLabel: "teh",
    repoUrl: source,
    commit: true,
    push: false,
  });

  assert.equal(result.renamed, true);
  assert.equal(result.site.label, "teh");
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("edit rename rollback memulihkan submodule saat commit gagal", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const nextSource = makeSiteSource(base, "teh-baru");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  git(root, ["submodule", "update", "--init", "--checkout", "--", "public/sites/kopi"]);

  const refLock = path.join(root, ".git", "refs", "heads", "main.lock");
  fs.writeFileSync(refLock, "");
  try {
    await assert.rejects(
      manager.editSite({
        label: "kopi",
        nextLabel: "teh",
        repoUrl: nextSource,
        commit: true,
        push: false,
      }),
      /commit|lock/i
    );
  } finally {
    fs.rmSync(refLock, { force: true });
  }

  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kopi")), true);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "teh")), false);
  assert.equal(
    fs.existsSync(path.join(root, ".git", "modules", "public", "sites", "kopi")),
    true
  );
  assert.equal(
    fs.existsSync(path.join(root, ".git", "modules", "public", "sites", "teh")),
    false
  );
  assert.match(
    fs.readFileSync(path.join(root, "public", "sites", "kopi", ".git"), "utf8"),
    /modules\/public\/sites\/kopi/
  );
  assert.match(
    fs.readFileSync(
      path.join(root, ".git", "modules", "public", "sites", "kopi", "config"),
      "utf8"
    ),
    /worktree = .*public\/sites\/kopi/
  );
  const gitmodules = fs.readFileSync(path.join(root, ".gitmodules"), "utf8");
  assert.match(gitmodules, /public\/sites\/kopi/);
  assert.doesNotMatch(gitmodules, /public\/sites\/teh/);
  const wrangler = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
  assert.match(wrangler, /kopi\.puvistoreable/);
  assert.doesNotMatch(wrangler, /teh\.puvistoreable/);
  assert.equal(git(root, ["status", "--porcelain"]), "");
  assert.doesNotThrow(() => git(root, ["submodule", "status"]));
});

test("edit menolak working tree kotor pada path terkait", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const manager = new SiteManager(root);
  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  fs.appendFileSync(path.join(root, "wrangler.toml"), "# perubahan lokal\n");

  await assert.rejects(
    manager.editSite({ label: "kopi", repoUrl: source, commit: true, push: false }),
    /perubahan lokal/
  );
});

test("edit berhasil saat perubahan tak terkait ada di root", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const nextSource = makeSiteSource(base, "kopi-baru");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  fs.writeFileSync(path.join(root, "README.md"), "catatan lokal\n");

  const result = await manager.editSite({
    label: "kopi",
    repoUrl: nextSource,
    commit: true,
    push: false,
  });

  assert.equal(result.committed, true);
  assert.equal(result.urlChanged, true);
  assert.equal(git(root, ["show", "--name-only", "--pretty=format:", "HEAD"]), ".gitmodules");
  assert.equal(fs.readFileSync(path.join(root, "README.md"), "utf8"), "catatan lokal\n");
  assert.match(git(root, ["status", "--porcelain"]), /^\?\? README\.md$/m);
});

test("edit menolak submodule situs yang kotor", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const nextSource = makeSiteSource(base, "kopi-baru");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  git(root, ["submodule", "update", "--init", "--checkout", "--", "public/sites/kopi"]);
  fs.writeFileSync(path.join(root, "public", "sites", "kopi", "index.html"), "kotor\n");

  await assert.rejects(
    manager.editSite({ label: "kopi", repoUrl: nextSource, commit: true, push: false }),
    /perubahan lokal/
  );
});

test("edit menolak label/route baru yang sudah dipakai", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const other = makeSiteSource(base, "my-kopi");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });
  await manager.addSite({
    label: "my-kopi",
    repoUrl: other,
    branch: "main",
    commit: true,
    push: false,
  });

  await assert.rejects(
    manager.editSite({
      label: "kopi",
      nextLabel: "my-kopi",
      repoUrl: source,
      commit: true,
      push: false,
    }),
    /sudah ada/
  );
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kopi")), true);
});

test("edit menolak situs yang tidak terdaftar", async (t) => {
  const { root } = makeFixture(t);
  const manager = new SiteManager(root);

  await assert.rejects(
    manager.editSite({
      label: "tidak-ada",
      repoUrl: "https://example.com/situs.git",
      commit: false,
      push: false,
    }),
    /tidak ditemukan/
  );
});

test("edit push gagal tetap menyimpan commit", async (t) => {
  allowFileProtocol(t);
  const { base, root } = makeFixture(t);
  const source = makeSiteSource(base, "kopi");
  const nextSource = makeSiteSource(base, "kopi-baru");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });

  await assert.rejects(
    manager.editSite({
      label: "kopi",
      repoUrl: nextSource,
      commit: true,
      push: true,
    }),
    /push gagal/
  );
  assert.equal(git(root, ["log", "-1", "--pretty=%s"]), "chore: ubah situs kopi");
  assert.match(
    fs.readFileSync(path.join(root, ".gitmodules"), "utf8"),
    /[\\/]source-kopi-baru$/m
  );
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("validasi nama dan email git", () => {
  assert.equal(validateGitName("  Nama Test  "), "Nama Test");
  assert.throws(() => validateGitName(""), /wajib diisi/);
  assert.throws(() => validateGitName("Nama\nTest"), /tidak valid/);
  assert.throws(() => validateGitName("-Nama"), /strip/);
  assert.throws(() => validateGitName("x".repeat(256)), /255/);

  assert.equal(validateGitEmail("  test@example.com  "), "test@example.com");
  assert.throws(() => validateGitEmail(""), /wajib diisi/);
  assert.throws(() => validateGitEmail("test@example.com\nlain"), /tidak valid/);
  assert.throws(() => validateGitEmail("-test@example.com"), /strip/);
  assert.throws(() => validateGitEmail("bukan-email"), /Format email/);
  assert.throws(() => validateGitEmail(`${"x".repeat(320)}@example.com`), /320/);
});

test("identitas git global terisolasi dan divalidasi", async (t) => {
  const { base, root } = makeFixture(t);
  const manager = new SiteManager(root);
  const configPath = path.join(base, "gitconfig");
  const previousGlobal = process.env.GIT_CONFIG_GLOBAL;
  const previousNoSystem = process.env.GIT_CONFIG_NOSYSTEM;

  process.env.GIT_CONFIG_GLOBAL = configPath;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  t.after(() => {
    if (previousGlobal === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previousGlobal;
    if (previousNoSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
    else process.env.GIT_CONFIG_NOSYSTEM = previousNoSystem;
  });

  git(root, ["config", "--unset", "user.name"]);
  git(root, ["config", "--unset", "user.email"]);

  assert.deepEqual(await manager.readGitIdentity(), {
    name: "",
    email: "",
    configured: false,
  });

  const saved = await manager.setGitIdentity({
    name: "Nama Test",
    email: "test@example.com",
  });
  assert.deepEqual(saved, {
    name: "Nama Test",
    email: "test@example.com",
    configured: true,
  });
  assert.deepEqual(await manager.readGitIdentity(), saved);

  const raw = fs.readFileSync(configPath, "utf8");
  assert.match(raw, /Nama Test/);
  assert.match(raw, /test@example\.com/);

  await assert.rejects(
    manager.setGitIdentity({ name: "-Nama", email: "test@example.com" }),
    /strip/
  );
  await assert.rejects(
    manager.setGitIdentity({ name: "Nama Test", email: "bukan-email" }),
    /Format email/
  );
  assert.deepEqual(await manager.readGitIdentity(), saved);
});

test("push membuat file timestamp dan mengirim commit ke origin", async (t) => {
  allowFileProtocol(t);
  const { origin, root } = makeRemoteFixture(t);
  const manager = new SiteManager(root);

  const first = await manager.pushToOrigin();
  assert.equal(first.pushed, true);
  assert.equal(first.branch, "main");
  assert.equal(first.file, "timestamp.txt");
  assert.equal(typeof first.output, "string");
  const firstStamp = fs.readFileSync(path.join(root, first.file), "utf8");
  assert.match(firstStamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\n$/);
  assert.equal(git(origin, ["rev-parse", "main"]), first.commit);
  assert.equal(git(root, ["rev-parse", "HEAD"]), first.commit);
  assert.equal(git(root, ["status", "--porcelain"]), "");

  const second = await manager.pushToOrigin();
  assert.equal(second.pushed, true);
  assert.equal(second.file, "timestamp.txt");
  assert.notEqual(
    fs.readFileSync(path.join(root, second.file), "utf8"),
    firstStamp
  );
  assert.equal(git(origin, ["rev-parse", "main"]), second.commit);
});

test("operasi situs pull otomatis saat remote punya commit baru", async (t) => {
  allowFileProtocol(t);
  const { base, origin, root } = makeRemoteFixture(t);
  const source = makeSiteSource(base, "kopi");
  const nextSource = makeSiteSource(base, "teh-baru");
  const manager = new SiteManager(root);

  await manager.addSite({
    label: "kopi",
    repoUrl: source,
    branch: "main",
    commit: true,
    push: false,
  });

  const peer = clonePeer(base, origin);
  const peerCommit = (message) => {
    git(peer, ["pull", "-q", "--ff-only", "origin", "main"]);
    fs.writeFileSync(path.join(peer, "README.md"), `${message}\n`);
    git(peer, ["add", "README.md"]);
    git(peer, ["commit", "-qm", message]);
    git(peer, ["push", "-q", "origin", "main"]);
  };

  peerCommit("peer satu");
  const added = await manager.addSite({
    label: "teh",
    repoUrl: nextSource,
    branch: "main",
    commit: true,
    push: true,
  });
  assert.equal(added.pushed, true);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "teh")), true);

  peerCommit("peer dua");
  const edited = await manager.editSite({
    label: "teh",
    nextLabel: "teh-baru",
    repoUrl: nextSource,
    commit: true,
    push: true,
  });
  assert.equal(edited.pushed, true);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "teh-baru")), true);

  peerCommit("peer tiga");
  const removed = await manager.removeSite({ label: "teh-baru", commit: true, push: true });
  assert.equal(removed.pushed, true);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "teh-baru")), false);
  assert.equal(git(root, ["status", "--porcelain"]), "");
});

test("push menolak HEAD detached", async (t) => {
  allowFileProtocol(t);
  const { root } = makeRemoteFixture(t);
  const manager = new SiteManager(root);
  git(root, ["checkout", "-q", "--detach"]);

  await assert.rejects(manager.pushToOrigin(), /detached/);
});

test("pull otomatis yang konflik ditandai untuk reset repo", async (t) => {
  allowFileProtocol(t);
  const { base, origin, root } = makeRemoteFixture(t);
  const manager = new SiteManager(root);
  const peer = clonePeer(base, origin);

  fs.writeFileSync(path.join(peer, "README.md"), "dari peer\n");
  git(peer, ["add", "README.md"]);
  git(peer, ["commit", "-qm", "peer"]);
  git(peer, ["push", "-q", "origin", "main"]);

  fs.writeFileSync(path.join(root, "README.md"), "dari lokal\n");
  git(root, ["add", "README.md"]);
  git(root, ["commit", "-qm", "lokal"]);

  await assert.rejects(manager.pushToOrigin(), (error) => {
    assert.equal(error.conflict, true);
    assert.match(error.message, /pull otomatis/i);
    return true;
  });
});

test("push deploy pull otomatis sebelum push", async (t) => {
  allowFileProtocol(t);
  const { base, origin, root } = makeRemoteFixture(t);
  const manager = new SiteManager(root);
  const peer = clonePeer(base, origin);

  fs.writeFileSync(path.join(peer, "peer.txt"), "dari peer\n");
  git(peer, ["add", "peer.txt"]);
  git(peer, ["commit", "-qm", "peer"]);
  git(peer, ["push", "-q", "origin", "main"]);

  fs.writeFileSync(path.join(root, "README.md"), "dari lokal\n");
  git(root, ["add", "README.md"]);
  git(root, ["commit", "-qm", "lokal"]);

  const result = await manager.pushToOrigin();
  assert.equal(result.pushed, true);
  assert.equal(result.file, "timestamp.txt");
  assert.equal(git(origin, ["rev-parse", "main"]), result.commit);
  assert.equal(git(root, ["rev-parse", "HEAD"]), result.commit);
  assert.equal(git(root, ["status", "--porcelain"]), "");
  assert.equal(fs.readFileSync(path.join(root, "peer.txt"), "utf8"), "dari peer\n");
});
