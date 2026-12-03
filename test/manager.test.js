"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SiteManager } = require("../src/core/manager");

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
  assert.equal(data.sites.every((site) => site.status === "ready"), true);

  const wrangler = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
  assert.match(wrangler, /pattern = "kopi\.puvistoreable\.web\.id\/\*"/);
  assert.match(wrangler, /pattern = "my-kopi\.puvistoreable\.web\.id\/\*"/);

  const result = await manager.removeSite({ label: "kopi", commit: false, push: false });
  assert.equal(result.routeRemoved, true);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kopi")), false);
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "my-kopi", "index.html")), true);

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
  assert.equal(
    fs.existsSync(path.join(root, "public", "sites", "kopi", "index.html")),
    true
  );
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

test("repo tanpa index.html ditolak dan dibersihkan", async (t) => {
  const previous = process.env.GIT_ALLOW_PROTOCOL;
  process.env.GIT_ALLOW_PROTOCOL = previous ? `${previous}:file` : "file";
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_ALLOW_PROTOCOL;
    else process.env.GIT_ALLOW_PROTOCOL = previous;
  });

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
  await assert.rejects(
    manager.addSite({
      label: "kosong",
      repoUrl: source,
      commit: false,
      push: false,
    }),
    /index\.html/
  );
  assert.equal(fs.existsSync(path.join(root, "public", "sites", "kosong")), false);
  assert.equal(fs.existsSync(path.join(root, ".gitmodules")), false);
  assert.doesNotMatch(
    fs.readFileSync(path.join(root, "wrangler.toml"), "utf8"),
    /kosong\.puvistoreable/
  );
  assert.equal(git(root, ["status", "--porcelain"]), "");
});
