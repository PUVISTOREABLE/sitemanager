"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { labelFromPath, parseGitmodulesList } = require("../src/core/gitmodules");

test("membaca path, url, branch, dan update", () => {
  const stdout = [
    "submodule.public/sites/kopi.path\npublic/sites/kopi",
    "submodule.public/sites/kopi.url\ngit@github.com:user/kopi.git",
    "submodule.public/sites/kopi.branch\nv2",
    "submodule.public/sites/kopi.update\nnone",
    "core.foo\nbar",
    "",
  ].join("\0");

  const entries = parseGitmodulesList(stdout);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].sectionPath, "public/sites/kopi");
  assert.equal(entries[0].path, "public/sites/kopi");
  assert.equal(entries[0].url, "git@github.com:user/kopi.git");
  assert.equal(entries[0].branch, "v2");
  assert.equal(entries[0].update, "none");
});

test("hanya menerima satu level folder di public/sites", () => {
  assert.equal(labelFromPath("public/sites/kopi"), "kopi");
  assert.equal(labelFromPath("public/sites/lain/kopi"), null);
  assert.equal(labelFromPath("public/sites/"), null);
  assert.equal(labelFromPath("vendor/kopi"), null);
});
