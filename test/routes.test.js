"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { addRoute, parseRouteBlocks, removeRoute } = require("../src/core/routes");
const {
  validateBranch,
  validateLabel,
  validateRepoUrl,
} = require("../src/core/labels");

const DOMAIN = "puvistoreable.web.id";
const BASE = `# config

name = "oneworker"

[[routes]]
pattern = "kopi.${DOMAIN}/*"
zone_name = "${DOMAIN}"

[[routes]]
pattern = "my-kopi.${DOMAIN}/*"
zone_name = "${DOMAIN}"
`;

test("menambah route tanpa menyentuh route lama", () => {
  const result = addRoute(BASE, "teh", DOMAIN);
  const { blocks } = parseRouteBlocks(result.text);
  assert.deepEqual(
    blocks.map((block) => block.pattern),
    [`kopi.${DOMAIN}/*`, `my-kopi.${DOMAIN}/*`, `teh.${DOMAIN}/*`]
  );
  assert.match(result.text, /teh\.puvistoreable\.web\.id\/\*/);
});

test("menolak route duplikat", () => {
  assert.throws(() => addRoute(BASE, "kopi", DOMAIN), /sudah ada/);
});

test("hapus label kopi tidak menghapus route my-kopi", () => {
  const result = removeRoute(BASE, "kopi", DOMAIN);
  assert.equal(result.removed, true);
  assert.doesNotMatch(result.text, /pattern = "kopi\./);
  assert.match(result.text, /pattern = "my-kopi\.puvistoreable\.web\.id\/\*"/);
});

test("hapus situs yang tidak punya route tidak mengubah teks", () => {
  const result = removeRoute(BASE, "tidak-ada", DOMAIN);
  assert.equal(result.removed, false);
  assert.equal(result.text, BASE);
});

test("route dengan urutan properti berbeda tetap terbaca dan terhapus", () => {
  const text = `[[routes]]
zone_name = "${DOMAIN}"
pattern = "kopi.${DOMAIN}/*"
`;
  const { blocks } = parseRouteBlocks(text);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].pattern, `kopi.${DOMAIN}/*`);
  assert.equal(removeRoute(text, "kopi", DOMAIN).removed, true);
});

test("CRLF dipertahankan", () => {
  const crlf = BASE.replace(/\n/g, "\r\n");
  const result = addRoute(crlf, "teh", DOMAIN);
  assert.match(result.text, /\r\n\[\[routes\]\]\r\n/);
  assert.equal(result.text.includes("\n\n"), false);
});

test("validasi label mengikuti aturan worker", () => {
  assert.equal(validateLabel("kopi-1", DOMAIN), "kopi-1");
  assert.throws(() => validateLabel("Kopi", DOMAIN), /huruf kecil/);
  assert.throws(() => validateLabel("-kopi", DOMAIN), /huruf kecil/);
  assert.throws(() => validateLabel("kopi-", DOMAIN), /huruf kecil/);
  assert.throws(() => validateLabel("www", DOMAIN), /www/);
  assert.throws(() => validateLabel("a".repeat(64), DOMAIN), /63/);
});

test("validasi branch dan URL", () => {
  assert.equal(validateBranch("v2"), "v2");
  assert.equal(validateBranch(""), "");
  assert.throws(() => validateBranch("-main"), /strip/);
  assert.throws(() => validateBranch("a..b"), /tidak diizinkan/);
  assert.throws(() => validateRepoUrl("--upload-pack=evil"), /strip/);
  assert.equal(validateRepoUrl("git@github.com:user/repo.git"), "git@github.com:user/repo.git");
});
