"use strict";

(function initQrLove(globalScope) {
  const ECC_INFO = {
    L: { bits: 1 },
    M: { bits: 0 },
    Q: { bits: 3 },
    H: { bits: 2 },
  };

  // Alignment pattern center coordinates per ISO/IEC 18004 (Versions 1-16).
  const ALIGNMENT_TABLE = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
  ];

  // [ecCodewordsPerBlock, numBlocks] per ISO/IEC 18004 Table 9 (Versions 1-16).
  const EC_BLOCK_TABLE = {
    L: [
      null,
      [7, 1], [10, 1], [15, 1], [20, 1], [26, 1], [18, 2], [20, 2], [24, 2],
      [30, 2], [18, 4], [20, 4], [24, 4], [26, 4], [30, 4], [22, 6], [24, 6],
    ],
    M: [
      null,
      [10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4],
      [22, 5], [26, 5], [30, 5], [22, 8], [22, 9], [24, 9], [24, 10], [28, 10],
    ],
    Q: [
      null,
      [13, 1], [22, 1], [18, 2], [26, 2], [18, 4], [24, 4], [18, 6], [22, 6],
      [20, 8], [24, 8], [28, 8], [26, 10], [24, 12], [20, 16], [30, 12], [24, 17],
    ],
    H: [
      null,
      [17, 1], [28, 1], [22, 2], [16, 4], [22, 4], [28, 4], [26, 5], [26, 6],
      [24, 8], [28, 8], [24, 11], [28, 11], [22, 16], [24, 16], [24, 18], [30, 16],
    ],
  };

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  {
    let val = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = val;
      GF_EXP[i + 255] = val;
      GF_LOG[val] = i;
      val <<= 1;
      if (val >= 256) val ^= 0x11d;
    }
  }

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecCount) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < ecCount; i++) {
      const next = new Uint8Array(poly.length + 1);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  function bchFormatInfo(eccBits, maskId) {
    const data = (eccBits << 3) | maskId;
    let rem = data << 10;
    for (let bit = 14; bit >= 10; bit--) {
      if ((rem >> bit) & 1) rem ^= 0x537 << (bit - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function golayVersionInfo(version) {
    let rem = version << 12;
    for (let bit = 17; bit >= 12; bit--) {
      if ((rem >> bit) & 1) rem ^= 0x1f25 << (bit - 12);
    }
    return (version << 12) | rem;
  }

  function createGrid(rows, cols = rows) {
    return Array.from({ length: rows }, () => new Uint8Array(cols));
  }

  function placeFinder(modules, reserved, row, col, size) {
    for (let dr = -1; dr <= 7; dr++) {
      const r = row + dr;
      if (r < 0 || r >= size) continue;
      for (let dc = -1; dc <= 7; dc++) {
        const c = col + dc;
        if (c < 0 || c >= size) continue;
        reserved[r][c] = 1;
        if (dr === -1 || dr === 7 || dc === -1 || dc === 7) {
          modules[r][c] = 0;
        } else {
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          modules[r][c] = dist === 2 ? 0 : 1;
        }
      }
    }
  }

  function placeAlignment(modules, reserved, row, col) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        reserved[row + dr][col + dc] = 1;
        const dist = Math.max(Math.abs(dr), Math.abs(dc));
        modules[row + dr][col + dc] = dist === 1 ? 0 : 1;
      }
    }
  }

  function setupBaseMatrix(version) {
    const size = version * 4 + 17;
    const modules = createGrid(size);
    const reserved = createGrid(size);

    placeFinder(modules, reserved, 0, 0, size);
    placeFinder(modules, reserved, 0, size - 7, size);
    placeFinder(modules, reserved, size - 7, 0, size);

    const align = ALIGNMENT_TABLE[version];
    for (const ar of align) {
      for (const ac of align) {
        const inTopLeft = ar < 9 && ac < 9;
        const inTopRight = ar < 9 && ac >= size - 8;
        const inBottomLeft = ar >= size - 8 && ac < 9;
        if (!inTopLeft && !inTopRight && !inBottomLeft) {
          placeAlignment(modules, reserved, ar, ac);
        }
      }
    }

    for (let i = 8; i < size - 8; i++) {
      const bit = i % 2 === 0 ? 1 : 0;
      reserved[6][i] = 1;
      modules[6][i] = bit;
      reserved[i][6] = 1;
      modules[i][6] = bit;
    }

    modules[version * 4 + 9][8] = 1;
    reserved[version * 4 + 9][8] = 1;

    for (let i = 0; i < 9; i++) {
      if (i !== 6) {
        reserved[8][i] = 1;
        reserved[i][8] = 1;
      }
    }
    for (let i = size - 8; i < size; i++) {
      reserved[8][i] = 1;
    }
    for (let i = size - 7; i < size; i++) {
      reserved[i][8] = 1;
    }

    if (version >= 7) {
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 3; j++) {
          reserved[i][size - 11 + j] = 1;
          reserved[size - 11 + j][i] = 1;
        }
      }
    }

    let freeModules = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c]) freeModules++;
      }
    }

    return { size, modules, reserved, freeModules };
  }

  function writeFormatAndVersion(modules, version, eccBits, maskId) {
    const size = modules.length;
    const fmt = bchFormatInfo(eccBits, maskId);

    for (let k = 0; k < 15; k++) {
      const bit = (fmt >> (14 - k)) & 1;

      if (k < 6) modules[8][k] = bit;
      else if (k === 6) modules[8][7] = bit;
      else if (k === 7) modules[8][8] = bit;
      else if (k === 8) modules[7][8] = bit;
      else modules[14 - k][8] = bit;

      if (k < 7) modules[size - 1 - k][8] = bit;
      else modules[8][size - 15 + k] = bit;
    }

    if (version >= 7) {
      const ver = golayVersionInfo(version);
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 3; j++) {
          const bit = (ver >> (i * 3 + j)) & 1;
          modules[i][size - 11 + j] = bit;
          modules[size - 11 + j][i] = bit;
        }
      }
    }
  }

  const MASK_FNS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  function matchesFinderPattern(line, start) {
    const a =
      line[start] === 1 &&
      line[start + 1] === 0 &&
      line[start + 2] === 1 &&
      line[start + 3] === 1 &&
      line[start + 4] === 1 &&
      line[start + 5] === 0 &&
      line[start + 6] === 1 &&
      line[start + 7] === 0 &&
      line[start + 8] === 0 &&
      line[start + 9] === 0 &&
      line[start + 10] === 0;
    if (a) return true;
    return (
      line[start] === 0 &&
      line[start + 1] === 0 &&
      line[start + 2] === 0 &&
      line[start + 3] === 0 &&
      line[start + 4] === 1 &&
      line[start + 5] === 0 &&
      line[start + 6] === 1 &&
      line[start + 7] === 1 &&
      line[start + 8] === 1 &&
      line[start + 9] === 0 &&
      line[start + 10] === 1
    );
  }

  function penaltyScore(modules) {
    const size = modules.length;
    let score = 0;
    let dark = 0;
    const colBuf = new Uint8Array(size);

    for (let r = 0; r < size; r++) {
      const row = modules[r];
      let runVal = row[0];
      let runLen = 0;
      for (let c = 0; c < size; c++) {
        const v = row[c];
        if (v) dark++;
        if (v === runVal) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runVal = v;
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
      for (let c = 0; c <= size - 11; c++) {
        if (matchesFinderPattern(row, c)) score += 40;
      }
    }

    for (let c = 0; c < size; c++) {
      let runVal = modules[0][c];
      let runLen = 0;
      for (let r = 0; r < size; r++) {
        const v = modules[r][c];
        colBuf[r] = v;
        if (v === runVal) {
          runLen++;
        } else {
          if (runLen >= 5) score += 3 + (runLen - 5);
          runVal = v;
          runLen = 1;
        }
      }
      if (runLen >= 5) score += 3 + (runLen - 5);
      for (let r = 0; r <= size - 11; r++) {
        if (matchesFinderPattern(colBuf, r)) score += 40;
      }
    }

    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (
          v === modules[r][c + 1] &&
          v === modules[r + 1][c] &&
          v === modules[r + 1][c + 1]
        ) {
          score += 3;
        }
      }
    }

    const percent = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(percent - 50) / 5) * 10;
    return score;
  }

  function pushBits(target, value, count) {
    for (let i = count - 1; i >= 0; i--) {
      target.push((value >> i) & 1);
    }
  }

  function encodeQrMatrix(text, preferredLevel = "M") {
    const bytes = new TextEncoder().encode(text);
    const levels = preferredLevel === "L" ? ["L"] : [preferredLevel, "L"];

    let chosen = null;
    for (const level of levels) {
      for (let version = 1; version <= 16; version++) {
        const base = setupBaseMatrix(version);
        const totalCodewords = Math.floor(base.freeModules / 8);
        const [ecPerBlock, numBlocks] = EC_BLOCK_TABLE[level][version];
        const totalDataCodewords = totalCodewords - ecPerBlock * numBlocks;
        const countBits = version <= 9 ? 8 : 16;
        const neededBits = 4 + countBits + bytes.length * 8;
        if (neededBits <= totalDataCodewords * 8) {
          chosen = {
            version,
            level,
            base,
            totalCodewords,
            ecPerBlock,
            numBlocks,
            totalDataCodewords,
            countBits,
          };
          break;
        }
      }
      if (chosen) break;
    }

    if (!chosen) {
      throw new Error("Teks terlalu panjang untuk QR Code (maksimal 586 byte UTF-8).");
    }

    const { version, level, base, ecPerBlock, numBlocks, totalDataCodewords, countBits } = chosen;
    const dataBits = [];
    pushBits(dataBits, 0b0100, 4);
    pushBits(dataBits, bytes.length, countBits);
    for (const byte of bytes) pushBits(dataBits, byte, 8);

    const maxDataBits = totalDataCodewords * 8;
    for (let i = 0; i < 4 && dataBits.length < maxDataBits; i++) dataBits.push(0);
    while (dataBits.length % 8 !== 0) dataBits.push(0);

    const dataBytes = new Uint8Array(totalDataCodewords);
    const byteCount = dataBits.length / 8;
    for (let i = 0; i < byteCount; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | dataBits[i * 8 + j];
      dataBytes[i] = b;
    }
    for (let i = byteCount; i < totalDataCodewords; i++) {
      dataBytes[i] = (i - byteCount) % 2 === 0 ? 0xec : 0x11;
    }

    const group2Blocks = totalDataCodewords % numBlocks;
    const group1Blocks = numBlocks - group2Blocks;
    const group1Data = Math.floor(totalDataCodewords / numBlocks);

    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < numBlocks; b++) {
      const len = b < group1Blocks ? group1Data : group1Data + 1;
      const slice = dataBytes.subarray(offset, offset + len);
      offset += len;
      blocks.push(slice);
      ecBlocks.push(rsEncode(slice, ecPerBlock));
    }

    const finalBits = [];
    const maxBlockLen = group2Blocks > 0 ? group1Data + 1 : group1Data;
    for (let i = 0; i < maxBlockLen; i++) {
      for (let b = 0; b < numBlocks; b++) {
        if (i < blocks[b].length) pushBits(finalBits, blocks[b][i], 8);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < numBlocks; b++) {
        pushBits(finalBits, ecBlocks[b][i], 8);
      }
    }

    const { size, modules, reserved } = base;
    let bitIdx = 0;
    let dir = -1;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = dir === -1 ? size - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!reserved[r][c]) {
            modules[r][c] = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
          }
        }
      }
      dir = -dir;
    }

    const eccBits = ECC_INFO[level].bits;
    let bestMatrix = null;
    let bestScore = Infinity;

    for (let maskId = 0; maskId < 8; maskId++) {
      const maskFn = MASK_FNS[maskId];
      const candidate = modules.map((row) => new Uint8Array(row));
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!reserved[r][c] && maskFn(r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      writeFormatAndVersion(candidate, version, eccBits, maskId);
      const score = penaltyScore(candidate);
      if (score < bestScore) {
        bestScore = score;
        bestMatrix = candidate;
      }
    }

    return {
      version,
      size,
      modules: bestMatrix,
      alignment: ALIGNMENT_TABLE[version],
    };
  }

  function fmt(n) {
    return Number(n.toFixed(2));
  }

  function roundedRectPath(x, y, w, h, tl, tr, br, bl) {
    const parts = [`M${fmt(x + tl)} ${fmt(y)}`];
    parts.push(`L${fmt(x + w - tr)} ${fmt(y)}`);
    if (tr > 0) parts.push(`A${fmt(tr)} ${fmt(tr)} 0 0 1 ${fmt(x + w)} ${fmt(y + tr)}`);
    parts.push(`L${fmt(x + w)} ${fmt(y + h - br)}`);
    if (br > 0) parts.push(`A${fmt(br)} ${fmt(br)} 0 0 1 ${fmt(x + w - br)} ${fmt(y + h)}`);
    parts.push(`L${fmt(x + bl)} ${fmt(y + h)}`);
    if (bl > 0) parts.push(`A${fmt(bl)} ${fmt(bl)} 0 0 1 ${fmt(x)} ${fmt(y + h - bl)}`);
    parts.push(`L${fmt(x)} ${fmt(y + tl)}`);
    if (tl > 0) parts.push(`A${fmt(tl)} ${fmt(tl)} 0 0 1 ${fmt(x + tl)} ${fmt(y)}`);
    parts.push("Z");
    return parts.join("");
  }

  function circlePath(cx, cy, r) {
    return (
      `M${fmt(cx - r)} ${fmt(cy)}` +
      `A${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(cx + r)} ${fmt(cy)}` +
      `A${fmt(r)} ${fmt(r)} 0 1 0 ${fmt(cx - r)} ${fmt(cy)}Z`
    );
  }

  function roundedRingPath(x, y, size, thickness, rOuter, rInner) {
    const outer = roundedRectPath(x, y, size, size, rOuter, rOuter, rOuter, rOuter);
    const inner = roundedRectPath(
      x + thickness,
      y + thickness,
      size - thickness * 2,
      size - thickness * 2,
      rInner,
      rInner,
      rInner,
      rInner
    );
    return `${outer}${inner}`;
  }

  function buildOrganicGridPath(grid, rows, cols, isSkipped, originX, originY, moduleSize) {
    const paths = [];
    const eps = moduleSize * 0.012;
    const rad = moduleSize * 0.44;
    const isolatedRad = moduleSize * 0.42;
    const filletRad = moduleSize * 0.34;

    const active = (r, c) =>
      r >= 0 && r < rows && c >= 0 && c < cols && grid[r][c] === 1 && !isSkipped(r, c);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (isSkipped(r, c)) continue;

        if (grid[r][c] === 1) {
          const top = active(r - 1, c);
          const right = active(r, c + 1);
          const bottom = active(r + 1, c);
          const left = active(r, c - 1);

          if (!top && !right && !bottom && !left) {
            paths.push(
              circlePath(
                originX + (c + 0.5) * moduleSize,
                originY + (r + 0.5) * moduleSize,
                isolatedRad
              )
            );
            continue;
          }

          const x0 = originX + c * moduleSize - (left ? eps : 0);
          const y0 = originY + r * moduleSize - (top ? eps : 0);
          const x1 = originX + (c + 1) * moduleSize + (right ? eps : 0);
          const y1 = originY + (r + 1) * moduleSize + (bottom ? eps : 0);
          paths.push(
            roundedRectPath(
              x0,
              y0,
              x1 - x0,
              y1 - y0,
              !top && !left ? rad : 0,
              !top && !right ? rad : 0,
              !bottom && !right ? rad : 0,
              !bottom && !left ? rad : 0
            )
          );
        } else {
          const ox0 = originX + c * moduleSize;
          const oy0 = originY + r * moduleSize;
          const ox1 = ox0 + moduleSize;
          const oy1 = oy0 + moduleSize;

          if (active(r - 1, c) && active(r, c - 1) && active(r - 1, c - 1)) {
            paths.push(
              `M${fmt(ox0)} ${fmt(oy0)}L${fmt(ox0 + filletRad)} ${fmt(oy0)}` +
                `A${fmt(filletRad)} ${fmt(filletRad)} 0 0 0 ${fmt(ox0)} ${fmt(oy0 + filletRad)}Z`
            );
          }
          if (active(r - 1, c) && active(r, c + 1) && active(r - 1, c + 1)) {
            paths.push(
              `M${fmt(ox1)} ${fmt(oy0)}L${fmt(ox1)} ${fmt(oy0 + filletRad)}` +
                `A${fmt(filletRad)} ${fmt(filletRad)} 0 0 0 ${fmt(ox1 - filletRad)} ${fmt(oy0)}Z`
            );
          }
          if (active(r + 1, c) && active(r, c + 1) && active(r + 1, c + 1)) {
            paths.push(
              `M${fmt(ox1)} ${fmt(oy1)}L${fmt(ox1 - filletRad)} ${fmt(oy1)}` +
                `A${fmt(filletRad)} ${fmt(filletRad)} 0 0 0 ${fmt(ox1)} ${fmt(oy1 - filletRad)}Z`
            );
          }
          if (active(r + 1, c) && active(r, c - 1) && active(r + 1, c - 1)) {
            paths.push(
              `M${fmt(ox0)} ${fmt(oy1)}L${fmt(ox0)} ${fmt(oy1 - filletRad)}` +
                `A${fmt(filletRad)} ${fmt(filletRad)} 0 0 0 ${fmt(ox0 + filletRad)} ${fmt(oy1)}Z`
            );
          }
        }
      }
    }

    return paths.join("");
  }

  function hashSeed(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function createPrng(seed) {
    let state = seed || 1;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function escapeXml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeHex(value, fallback) {
    return /^#[0-9a-fA-F]{6}$/.test(String(value || "")) ? String(value) : fallback;
  }

  function buildHeartPath(offsetY) {
    const dy = offsetY;
    return (
      `M500 ${fmt(324 + dy)}` +
      `C565 ${fmt(224 + dy)} 884 ${fmt(228 + dy)} 884 ${fmt(470 + dy)}` +
      `C884 ${fmt(662 + dy)} 718 ${fmt(796 + dy)} 500 ${fmt(922 + dy)}` +
      `C282 ${fmt(796 + dy)} 116 ${fmt(662 + dy)} 116 ${fmt(470 + dy)}` +
      `C116 ${fmt(228 + dy)} 435 ${fmt(224 + dy)} 500 ${fmt(324 + dy)}Z`
    );
  }

  function roundedPolygonPath(points, radius) {
    const parts = [];
    const total = points.length;
    for (let i = 0; i < total; i++) {
      const prev = points[(i - 1 + total) % total];
      const curr = points[i];
      const next = points[(i + 1) % total];
      const v1x = prev.x - curr.x;
      const v1y = prev.y - curr.y;
      const v2x = next.x - curr.x;
      const v2y = next.y - curr.y;
      const d1 = Math.hypot(v1x, v1y);
      const d2 = Math.hypot(v2x, v2y);
      const r = Math.min(radius, d1 * 0.4, d2 * 0.4);
      const ax = curr.x + (v1x / d1) * r;
      const ay = curr.y + (v1y / d1) * r;
      const bx = curr.x + (v2x / d2) * r;
      const by = curr.y + (v2y / d2) * r;
      parts.push(
        `${i === 0 ? "M" : "L"}${fmt(ax)} ${fmt(ay)}Q${fmt(curr.x)} ${fmt(curr.y)} ${fmt(bx)} ${fmt(by)}`
      );
    }
    parts.push("Z");
    return parts.join("");
  }

  const FRAME_BUILDERS = {
    heart(offsetY) {
      return {
        path: buildHeartPath(offsetY),
        qrSize: 370,
        qrCenterY: 543 + offsetY,
        dec: { x: 109, y: 230 + offsetY, cols: 34, rows: 31 },
        accents: [
          { x: 204, y: 276 + offsetY, r: 108 },
          { x: 796, y: 276 + offsetY, r: 108 },
        ],
      };
    },
    circle(offsetY) {
      const cy = 588 + offsetY;
      return {
        path: circlePath(500, cy, 350),
        qrSize: 390,
        qrCenterY: cy,
        dec: { x: 144, y: cy - 356, cols: 31, rows: 31 },
        accents: [],
      };
    },
    square(offsetY) {
      const cy = 588 + offsetY;
      return {
        path: roundedRectPath(160, cy - 340, 680, 680, 96, 96, 96, 96),
        qrSize: 420,
        qrCenterY: cy,
        dec: { x: 155, y: cy - 345, cols: 30, rows: 30 },
        accents: [],
      };
    },
    hexagon(offsetY) {
      const cy = 588 + offsetY;
      const r = 365;
      const pts = Array.from({ length: 6 }, (_, k) => {
        const angle = (k * Math.PI) / 3;
        return { x: 500 + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
      });
      return {
        path: roundedPolygonPath(pts, 36),
        qrSize: 380,
        qrCenterY: cy,
        dec: { x: 132, y: cy - 322, cols: 32, rows: 28 },
        accents: [],
      };
    },
    diamond(offsetY) {
      const cy = 588 + offsetY;
      const pts = [
        { x: 500, y: cy - 362 },
        { x: 885, y: cy },
        { x: 500, y: cy + 362 },
        { x: 115, y: cy },
      ];
      return {
        path: roundedPolygonPath(pts, 32),
        qrSize: 316,
        qrCenterY: cy,
        dec: { x: 109, y: cy - 368, cols: 34, rows: 32 },
        accents: [],
      };
    },
    star(offsetY) {
      const cy = 602 + offsetY;
      const pts = Array.from({ length: 10 }, (_, k) => {
        const angle = -Math.PI / 2 + (k * Math.PI) / 5;
        const r = k % 2 === 0 ? 390 : 252;
        return { x: 500 + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
      });
      return {
        path: roundedPolygonPath(pts, 22),
        qrSize: 312,
        qrCenterY: cy,
        dec: { x: 120, y: cy - 391, cols: 33, rows: 33 },
        accents: [],
      };
    },
  };

  function renderSvg({
    text,
    caption = "SCAN ME",
    shape = "heart",
    bgColor = "#1c100b",
    heartColor = "#ffffff",
    moduleColor = bgColor,
    textColor = heartColor,
  }) {
    const cleanText = String(text || "").trim();
    if (!cleanText) {
      throw new Error("URL atau teks wajib diisi.");
    }

    const bg = sanitizeHex(bgColor, "#1c100b");
    const fg = sanitizeHex(heartColor, "#ffffff");
    const mod = sanitizeHex(moduleColor, bg);
    const txt = sanitizeHex(textColor, fg);
    const cleanCaption = String(caption ?? "").trim();
    const hasCaption = cleanCaption.length > 0;
    const offsetY = hasCaption ? 0 : -84;
    const buildFrame = FRAME_BUILDERS[shape] || FRAME_BUILDERS.heart;
    const frame = buildFrame(offsetY);

    const qr = encodeQrMatrix(cleanText, "M");
    const n = qr.size;
    const qrSize = frame.qrSize;
    const qrX = 500 - qrSize / 2;
    const qrY = frame.qrCenterY - qrSize / 2;
    const m = qrSize / n;
    const quiet = Math.max(16, Math.min(22, m * 1.45));

    const alignCenters = [];
    for (const ar of qr.alignment) {
      for (const ac of qr.alignment) {
        const inTopLeft = ar < 9 && ac < 9;
        const inTopRight = ar < 9 && ac >= n - 8;
        const inBottomLeft = ar >= n - 8 && ac < 9;
        if (!inTopLeft && !inTopRight && !inBottomLeft) {
          alignCenters.push([ar, ac]);
        }
      }
    }

    const isQrPatternCell = (r, c) => {
      if (r < 7 && c < 7) return true;
      if (r < 7 && c >= n - 7) return true;
      if (r >= n - 7 && c < 7) return true;
      for (const [ar, ac] of alignCenters) {
        if (Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2) return true;
      }
      return false;
    };

    const qrModulesPath = buildOrganicGridPath(qr.modules, n, n, isQrPatternCell, qrX, qrY, m);

    const finderOrigins = [
      [qrX, qrY],
      [qrX + (n - 7) * m, qrY],
      [qrX, qrY + (n - 7) * m],
    ];
    const finderPaths = finderOrigins
      .map(([fx, fy]) => {
        const outer = roundedRingPath(fx, fy, 7 * m, m, 2.0 * m, 1.0 * m);
        const dot = roundedRectPath(
          fx + 2 * m,
          fy + 2 * m,
          3 * m,
          3 * m,
          0.9 * m,
          0.9 * m,
          0.9 * m,
          0.9 * m
        );
        return `${outer}${dot}`;
      })
      .join("");

    const alignPaths = alignCenters
      .map(([ar, ac]) => {
        const ax = qrX + (ac - 2) * m;
        const ay = qrY + (ar - 2) * m;
        const ring = roundedRingPath(ax, ay, 5 * m, m, 1.3 * m, 0.55 * m);
        const dot = circlePath(qrX + (ac + 0.5) * m, qrY + (ar + 0.5) * m, 0.45 * m);
        return `${ring}${dot}`;
      })
      .join("");

    // Decorative filler modules fill the frame outside the QR quiet zone and accents.
    const decCell = 23;
    const { x: decX, y: decY, cols: decCols, rows: decRows } = frame.dec;
    const decGrid = createGrid(decRows, decCols);
    const rng = createPrng(hashSeed(cleanText));

    const safeX0 = qrX - quiet;
    const safeY0 = qrY - quiet;
    const safeX1 = qrX + qrSize + quiet;
    const safeY1 = qrY + qrSize + quiet;

    const isDecSkipped = (r, c) => {
      const cx0 = decX + c * decCell;
      const cy0 = decY + r * decCell;
      const cx1 = cx0 + decCell;
      const cy1 = cy0 + decCell;
      if (cx1 > safeX0 && cx0 < safeX1 && cy1 > safeY0 && cy0 < safeY1) return true;

      const mx = (cx0 + cx1) * 0.5;
      const my = (cy0 + cy1) * 0.5;
      for (const accent of frame.accents) {
        if (Math.hypot(mx - accent.x, my - accent.y) < accent.r) return true;
      }
      return false;
    };

    for (let r = 0; r < decRows; r++) {
      for (let c = 0; c < decCols; c++) {
        decGrid[r][c] = rng() < 0.5 ? 1 : 0;
      }
    }

    const decPath = buildOrganicGridPath(
      decGrid,
      decRows,
      decCols,
      isDecSkipped,
      decX,
      decY,
      decCell
    );

    const accentArcsPath = frame.accents
      .map((accent) => {
        const outer = roundedRingPath(accent.x - 86, accent.y - 86, 172, 22, 68, 46);
        const core = roundedRectPath(accent.x - 42, accent.y - 42, 84, 84, 34, 34, 34, 34);
        return `${outer}${core}`;
      })
      .join("");
    const accentNode = accentArcsPath
      ? `<path d="${accentArcsPath}" fill="${mod}" fill-rule="evenodd"/>`
      : "";

    const captionFontSize = Math.min(
      112,
      Math.max(46, Math.round(780 / Math.max(7, cleanCaption.length * 0.78)))
    );
    const captionNode = hasCaption
      ? `<text x="500" y="176" text-anchor="middle" fill="${txt}" ` +
        `font-family="Georgia, 'Times New Roman', Times, serif" ` +
        `font-size="${captionFontSize}" font-weight="400" letter-spacing="5">` +
        `${escapeXml(cleanCaption)}</text>`
      : "";

    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" width="1000" height="1000">` +
      `<defs><clipPath id="qr-frame-clip"><path d="${frame.path}"/></clipPath></defs>` +
      `<rect width="1000" height="1000" fill="${bg}"/>` +
      captionNode +
      `<g clip-path="url(#qr-frame-clip)">` +
      `<path d="${frame.path}" fill="${fg}"/>` +
      `<path d="${decPath}" fill="${mod}"/>` +
      accentNode +
      `<rect x="${fmt(safeX0)}" y="${fmt(safeY0)}" width="${fmt(safeX1 - safeX0)}" height="${fmt(safeY1 - safeY0)}" rx="${fmt(quiet * 0.45)}" fill="${fg}"/>` +
      `<path d="${qrModulesPath}" fill="${mod}"/>` +
      `<path d="${finderPaths}${alignPaths}" fill="${mod}" fill-rule="evenodd"/>` +
      `</g>` +
      `</svg>`
    );
  }

  globalScope.qrLove = {
    encodeQrMatrix,
    renderSvg,
  };
})(window);
