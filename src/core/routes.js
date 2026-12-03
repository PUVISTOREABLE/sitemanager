"use strict";

const ROUTE_HEADER = "[[routes]]";
const PATTERN_RE = /^\s*pattern\s*=\s*"([^"]*)"\s*(?:#.*)?$/;

function detectEol(text) {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

function toLines(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function isHeader(line) {
  return line.trim().startsWith("[");
}

/**
 * Returns every [[routes]] block with its pattern. A block runs from its
 * header to the next table header (or EOF), so property order inside a block
 * does not matter.
 */
function parseRouteBlocks(text) {
  const lines = toLines(text);
  const blocks = [];

  for (let start = 0; start < lines.length; start++) {
    if (lines[start].trim() !== ROUTE_HEADER) continue;

    let end = start + 1;
    while (end < lines.length && !isHeader(lines[end])) end++;

    let pattern = null;
    let patternLine = -1;
    for (let i = start + 1; i < end; i++) {
      const match = lines[i].match(PATTERN_RE);
      if (match) {
        pattern = match[1];
        patternLine = i;
        break;
      }
    }

    blocks.push({ start, end, pattern, patternLine });
    start = end - 1;
  }

  return { blocks, lines };
}

function routePattern(label, rootDomain) {
  return `${label}.${rootDomain}/*`;
}

function addRoute(text, label, rootDomain) {
  const pattern = routePattern(label, rootDomain);
  const { blocks, lines } = parseRouteBlocks(text);

  if (blocks.some((block) => block.pattern === pattern)) {
    throw new Error(`Route ${pattern} sudah ada di wrangler.toml.`);
  }

  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  const eol = detectEol(text);
  const next = [...lines];
  if (next.length > 0) next.push("");
  next.push(ROUTE_HEADER, `pattern = "${pattern}"`, `zone_name = "${rootDomain}"`);

  return { text: `${next.join(eol)}${eol}`, pattern };
}

function removeRoute(text, label, rootDomain) {
  const pattern = routePattern(label, rootDomain);
  const { blocks, lines } = parseRouteBlocks(text);
  const matches = blocks.filter((block) => block.pattern === pattern);

  if (matches.length === 0) return { text, removed: false, pattern };
  if (matches.length > 1) {
    throw new Error(`Ditemukan ${matches.length} route ${pattern}; perbaiki wrangler.toml manual dulu.`);
  }

  const block = matches[0];
  let end = block.end;
  while (end > block.start && lines[end - 1].trim() === "") end--;

  const next = [...lines.slice(0, block.start), ...lines.slice(end)];
  const eol = detectEol(text);

  // Collapse blank runs introduced by removing a block, keeping one separator.
  const clean = [];
  for (const line of next) {
    if (line.trim() === "" && clean.length > 0 && clean[clean.length - 1].trim() === "") continue;
    clean.push(line);
  }
  while (clean.length > 0 && clean[clean.length - 1].trim() === "") clean.pop();

  return {
    text: clean.length === 0 ? "" : `${clean.join(eol)}${eol}`,
    removed: true,
    pattern,
  };
}

module.exports = { addRoute, parseRouteBlocks, removeRoute, routePattern, detectEol };
