/* OrionWeb/js/qr.js — Zero-Dependency Offline QR Code Encoder & Canvas Renderer */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
})();

function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
        const next = new Array(poly.length + 1).fill(0);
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
    const res = new Uint8Array(data.length + ecCount);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
        const coef = res[i];
        if (coef !== 0) {
            for (let j = 1; j < gen.length; j++) {
                res[i + j] ^= gfMul(gen[j], coef);
            }
        }
    }
    return res.slice(data.length);
}

// Versions 1..10 at ECC Level M: [totalDataCodewords, ecPerBlock, blocksG1, dataG1, blocksG2, dataG2, alignmentCenters]
const QR_VERSIONS_M = {
    1:  { totalData: 16,  ec: 10, b1: 1, d1: 16, b2: 0, d2: 0, align: [] },
    2:  { totalData: 28,  ec: 16, b1: 1, d1: 28, b2: 0, d2: 0, align: [6, 18] },
    3:  { totalData: 44,  ec: 26, b1: 1, d1: 44, b2: 0, d2: 0, align: [6, 22] },
    4:  { totalData: 64,  ec: 18, b1: 2, d1: 32, b2: 0, d2: 0, align: [6, 26] },
    5:  { totalData: 86,  ec: 24, b1: 2, d1: 43, b2: 0, d2: 0, align: [6, 30] },
    6:  { totalData: 108, ec: 16, b1: 4, d1: 27, b2: 0, d2: 0, align: [6, 34] },
    7:  { totalData: 124, ec: 18, b1: 4, d1: 31, b2: 0, d2: 0, align: [6, 22, 38] },
    8:  { totalData: 154, ec: 22, b1: 2, d1: 38, b2: 2, d2: 39, align: [6, 24, 42] },
    9:  { totalData: 182, ec: 22, b1: 3, d1: 36, b2: 2, d2: 37, align: [6, 26, 46] },
    10: { totalData: 216, ec: 26, b1: 4, d1: 43, b2: 1, d2: 44, align: [6, 28, 50] }
};

function encodeUtf8Bytes(text) {
    if (typeof TextEncoder !== 'undefined') {
        return Array.from(new TextEncoder().encode(String(text || '')));
    }
    const str = unescape(encodeURIComponent(String(text || '')));
    const out = [];
    for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i));
    return out;
}

function chooseVersion(byteLen) {
    for (let v = 1; v <= 10; v++) {
        const capBits = QR_VERSIONS_M[v].totalData * 8;
        const headerBits = 4 + (v <= 9 ? 8 : 16);
        if (headerBits + byteLen * 8 <= capBits) return v;
    }
    throw new Error('QR payload too long for Versions 1-10 (Level M).');
}

function buildCodewords(bytes, version) {
    const spec = QR_VERSIONS_M[version];
    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    // Byte mode indicator (0100) + char count
    pushBits(0b0100, 4);
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.totalData * 8;
    const terminatorLen = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < terminatorLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
        let val = 0;
        for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
        data.push(val);
    }

    let padIdx = 0;
    const padBytes = [0xec, 0x11];
    while (data.length < spec.totalData) {
        data.push(padBytes[padIdx % 2]);
        padIdx++;
    }

    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let i = 0; i < spec.b1; i++) {
        const blk = data.slice(offset, offset + spec.d1);
        offset += spec.d1;
        dataBlocks.push(blk);
        ecBlocks.push(Array.from(rsEncode(blk, spec.ec)));
    }
    for (let i = 0; i < spec.b2; i++) {
        const blk = data.slice(offset, offset + spec.d2);
        offset += spec.d2;
        dataBlocks.push(blk);
        ecBlocks.push(Array.from(rsEncode(blk, spec.ec)));
    }

    const interleaved = [];
    const maxDataLen = Math.max(spec.d1, spec.d2);
    for (let c = 0; c < maxDataLen; c++) {
        for (let b = 0; b < dataBlocks.length; b++) {
            if (c < dataBlocks[b].length) interleaved.push(dataBlocks[b][c]);
        }
    }
    for (let c = 0; c < spec.ec; c++) {
        for (let b = 0; b < ecBlocks.length; b++) {
            interleaved.push(ecBlocks[b][c]);
        }
    }
    return interleaved;
}

function getFormatBitsM(maskPattern) {
    // Error correction M = 00 (5-bit data = 00xxx)
    const data = (0b00 << 3) | maskPattern;
    let rem = data << 10;
    const gen = 0b10100110111;
    for (let i = 14; i >= 10; i--) {
        if ((rem >>> i) & 1) rem ^= gen << (i - 10);
    }
    return ((data << 10) | rem) ^ 0b101010000010010;
}

function getVersionBits(version) {
    if (version < 7) return 0;
    let rem = version << 12;
    const gen = 0b1111100100101;
    for (let i = 17; i >= 12; i--) {
        if ((rem >>> i) & 1) rem ^= gen << (i - 12);
    }
    return (version << 12) | rem;
}

function createBaseMatrix(version) {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setMod = (r, c, dark, fn = true) => {
        if (r < 0 || c < 0 || r >= size || c >= size) return;
        modules[r][c] = dark ? 1 : 0;
        if (fn) isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
                const r = r0 + dr;
                const c = c0 + dc;
                if (r < 0 || c < 0 || r >= size || c >= size) continue;
                const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const dark = inOuter && (
                    dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
                    (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
                );
                setMod(r, c, dark, true);
            }
        }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const centers = QR_VERSIONS_M[version].align;
    for (let i = 0; i < centers.length; i++) {
        for (let j = 0; j < centers.length; j++) {
            const cr = centers[i];
            const cc = centers[j];
            const overlapsFinder =
                (cr <= 8 && cc <= 8) ||
                (cr <= 8 && cc >= size - 9) ||
                (cr >= size - 9 && cc <= 8);
            if (overlapsFinder) continue;
            for (let dr = -2; dr <= 2; dr++) {
                for (let dc = -2; dc <= 2; dc++) {
                    const dist = Math.max(Math.abs(dr), Math.abs(dc));
                    setMod(cr + dr, cc + dc, dist === 2 || dist === 0, true);
                }
            }
        }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
        const dark = i % 2 === 0;
        if (!isFunc[6][i]) setMod(6, i, dark, true);
        if (!isFunc[i][6]) setMod(i, 6, dark, true);
    }

    // Dark module & format info reservations
    setMod(size - 8, 8, true, true);
    for (let i = 0; i < 9; i++) {
        if (i !== 6) {
            isFunc[8][i] = 1;
            isFunc[i][8] = 1;
        }
    }
    for (let i = 0; i < 8; i++) {
        isFunc[8][size - 1 - i] = 1;
        if (i < 7) isFunc[size - 1 - i][8] = 1;
    }

    // Version info for >= 7
    if (version >= 7) {
        const vBits = getVersionBits(version);
        for (let i = 0; i < 18; i++) {
            const dark = ((vBits >>> i) & 1) === 1;
            const r = Math.floor(i / 3);
            const c = size - 11 + (i % 3);
            setMod(r, c, dark, true);
            setMod(c, r, dark, true);
        }
    }

    return { size, modules, isFunc };
}

function applyDataAndMask(base, codewords, maskId) {
    const { size, modules, isFunc } = base;
    const grid = modules.map(row => new Uint8Array(row));

    const maskBit = (r, c) => {
        switch (maskId) {
            case 0: return (r + c) % 2 === 0;
            case 1: return r % 2 === 0;
            case 2: return c % 3 === 0;
            case 3: return (r + c) % 3 === 0;
            case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
            case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
            case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
            case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
            default: return false;
        }
    };

    const bitStream = [];
    for (const cw of codewords) {
        for (let b = 7; b >= 0; b--) bitStream.push((cw >>> b) & 1);
    }

    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let step = 0; step < size; step++) {
            const r = upward ? (size - 1 - step) : step;
            for (let dx = 0; dx < 2; dx++) {
                const c = right - dx;
                if (isFunc[r][c]) continue;
                const bit = bitIdx < bitStream.length ? bitStream[bitIdx++] : 0;
                grid[r][c] = (bit ^ (maskBit(r, c) ? 1 : 0)) ? 1 : 0;
            }
        }
        upward = !upward;
    }

    // Write format info
    const fmt = getFormatBitsM(maskId);
    for (let i = 0; i < 15; i++) {
        const dark = ((fmt >>> i) & 1) ? 1 : 0;
        if (i < 6) grid[i][8] = dark;
        else if (i < 8) grid[i + 1][8] = dark;
        else grid[size - 15 + i][8] = dark;

        if (i < 8) grid[8][size - 1 - i] = dark;
        else if (i < 9) grid[8][7] = dark;
        else grid[8][14 - i] = dark;
    }

    return grid;
}

function scoreQrMatrix(grid) {
    const n = grid.length;
    let penalty = 0;

    // N1: 5+ consecutive modules in row or column
    for (let r = 0; r < n; r++) {
        let runColor = grid[r][0], runLen = 1;
        for (let c = 1; c < n; c++) {
            if (grid[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = grid[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < n; c++) {
        let runColor = grid[0][c], runLen = 1;
        for (let r = 1; r < n; r++) {
            if (grid[r][c] === runColor) {
                runLen++;
            } else {
                if (runLen >= 5) penalty += 3 + (runLen - 5);
                runColor = grid[r][c];
                runLen = 1;
            }
        }
        if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // N2: 2x2 blocks
    for (let r = 0; r < n - 1; r++) {
        for (let c = 0; c < n - 1; c++) {
            const v = grid[r][c];
            if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
                penalty += 3;
            }
        }
    }

    // N3: 1:1:3:1:1 finder-like patterns
    const matchPattern = (arr) => {
        for (let i = 0; i <= arr.length - 11; i++) {
            const p1 = arr[i] === 1 && arr[i+1] === 0 && arr[i+2] === 1 && arr[i+3] === 1 && arr[i+4] === 1 &&
                       arr[i+5] === 0 && arr[i+6] === 1 && arr[i+7] === 0 && arr[i+8] === 0 && arr[i+9] === 0 && arr[i+10] === 0;
            const p2 = arr[i] === 0 && arr[i+1] === 0 && arr[i+2] === 0 && arr[i+3] === 0 && arr[i+4] === 1 &&
                       arr[i+5] === 0 && arr[i+6] === 1 && arr[i+7] === 1 && arr[i+8] === 1 && arr[i+9] === 0 && arr[i+10] === 1;
            if (p1 || p2) penalty += 40;
        }
    };
    for (let r = 0; r < n; r++) matchPattern(grid[r]);
    for (let c = 0; c < n; c++) {
        const col = new Uint8Array(n);
        for (let r = 0; r < n; r++) col[r] = grid[r][c];
        matchPattern(col);
    }

    // N4: dark module balance
    let darkCount = 0;
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) darkCount += grid[r][c];
    }
    const pct = (darkCount * 100) / (n * n);
    const prev5 = Math.floor(Math.abs(pct - 50) / 5);
    penalty += prev5 * 10;

    return penalty;
}

export function generateQrMatrix(text) {
    const bytes = encodeUtf8Bytes(text);
    const version = chooseVersion(bytes.length);
    const codewords = buildCodewords(bytes, version);
    const base = createBaseMatrix(version);

    let bestGrid = null;
    let bestScore = Infinity;
    for (let m = 0; m < 8; m++) {
        const candidate = applyDataAndMask(base, codewords, m);
        const s = scoreQrMatrix(candidate);
        if (s < bestScore) {
            bestScore = s;
            bestGrid = candidate;
        }
    }
    return bestGrid;
}

export function renderQrToCanvas(canvas, text, opts = {}) {
    if (!canvas) return null;
    const grid = generateQrMatrix(text);
    const size = grid.length;
    const targetPx = Math.max(160, Number(opts.size || 240));
    const quietModules = Math.max(2, Number(opts.quietModules ?? 4));
    const totalModules = size + quietModules * 2;
    const modulePx = Math.max(3, Math.floor(targetPx / totalModules));
    const canvasPx = totalModules * modulePx;

    canvas.width = canvasPx;
    canvas.height = canvasPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = opts.lightColor || '#ffffff';
    ctx.fillRect(0, 0, canvasPx, canvasPx);

    ctx.fillStyle = opts.darkColor || '#0f172a';
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
            if (grid[r][c]) {
                ctx.fillRect(
                    (c + quietModules) * modulePx,
                    (r + quietModules) * modulePx,
                    modulePx,
                    modulePx
                );
            }
        }
    }
    return canvas;
}

export function generateQrDataUrl(text, opts = {}) {
    if (typeof document === 'undefined') return '';
    const canvas = document.createElement('canvas');
    renderQrToCanvas(canvas, text, opts);
    return canvas.toDataURL('image/png');
}

if (typeof window !== 'undefined') {
    window.generateOrionQrMatrix = generateQrMatrix;
    window.renderOrionQrToCanvas = renderQrToCanvas;
    window.generateOrionQrDataUrl = generateQrDataUrl;
}
