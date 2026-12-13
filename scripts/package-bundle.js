/* scripts/package-bundle.js — Deterministic POSIX ZIP packager (no backslashes, no ./, ZIP_DEFLATED) */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const sourceDir = path.resolve(__dirname, '..', '..', 'OrionWeb');
const outZipPath = path.resolve(__dirname, '..', 'bundle.zip');

if (!fs.existsSync(sourceDir)) {
    throw new Error(`Source directory not found: ${sourceDir}`);
}

const EXCLUDED_EXACT = new Set(['version.json', '.gitignore', 'database.rules.json']);
const EXCLUDED_EXTS = new Set(['.zip', '.md']);

function collectFiles(dir, prefix = '') {
    const results = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
        if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '.DS_Store' || entry.name === 'Thumbs.db') {
            continue;
        }
        const fullPath = path.join(dir, entry.name);
        const relPosix = prefix ? `${prefix}/${entry.name}` : entry.name;

        if (entry.isDirectory()) {
            results.push(...collectFiles(fullPath, relPosix));
        } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (EXCLUDED_EXACT.has(relPosix) || EXCLUDED_EXTS.has(ext)) {
                continue;
            }
            if (relPosix.includes('\\') || relPosix.startsWith('./') || relPosix.startsWith('/')) {
                throw new Error(`Invalid POSIX ZIP path: ${relPosix}`);
            }
            results.push({ fullPath, relPosix });
        }
    }
    return results;
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
}

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date) {
    const d = date instanceof Date ? date : new Date();
    const dosTime = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
    const dosDate = (((Math.max(1980, d.getFullYear()) - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
    return { dosTime, dosDate };
}

function buildPosixZip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const item of files) {
        const raw = fs.readFileSync(item.fullPath);
        const compressed = zlib.deflateRawSync(raw, { level: 9 });
        const nameBuf = Buffer.from(item.relPosix, 'utf8');
        const crc = crc32(raw);
        const stat = fs.statSync(item.fullPath);
        const { dosTime, dosDate } = toDosTimeDate(stat.mtime);

        // Local file header (30 bytes + filename)
        const lfh = Buffer.alloc(30);
        lfh.writeUInt32LE(0x04034b50, 0);
        lfh.writeUInt16LE(20, 4);           // version needed to extract (2.0)
        lfh.writeUInt16LE(0x0800, 6);       // UTF-8 filename flag
        lfh.writeUInt16LE(8, 8);            // compression method: 8 = ZIP_DEFLATED
        lfh.writeUInt16LE(dosTime, 10);
        lfh.writeUInt16LE(dosDate, 12);
        lfh.writeUInt32LE(crc, 14);
        lfh.writeUInt32LE(compressed.length, 18);
        lfh.writeUInt32LE(raw.length, 22);
        lfh.writeUInt16LE(nameBuf.length, 26);
        lfh.writeUInt16LE(0, 28);

        localParts.push(lfh, nameBuf, compressed);

        // Central directory header (46 bytes + filename)
        const cdh = Buffer.alloc(46);
        cdh.writeUInt32LE(0x02014b50, 0);
        cdh.writeUInt16LE(0x031e, 4);       // version made by: Unix (3) + spec 3.0
        cdh.writeUInt16LE(20, 6);           // version needed
        cdh.writeUInt16LE(0x0800, 8);       // UTF-8 filename flag
        cdh.writeUInt16LE(8, 10);           // ZIP_DEFLATED
        cdh.writeUInt16LE(dosTime, 12);
        cdh.writeUInt16LE(dosDate, 14);
        cdh.writeUInt32LE(crc, 16);
        cdh.writeUInt32LE(compressed.length, 20);
        cdh.writeUInt32LE(raw.length, 24);
        cdh.writeUInt16LE(nameBuf.length, 28);
        cdh.writeUInt16LE(0, 30);           // extra len
        cdh.writeUInt16LE(0, 32);           // comment len
        cdh.writeUInt16LE(0, 34);           // disk start
        cdh.writeUInt16LE(0, 36);           // internal attrs
        cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38); // POSIX file mode
        cdh.writeUInt32LE(offset, 42);

        centralParts.push(cdh, nameBuf);
        offset += lfh.length + nameBuf.length + compressed.length;
    }

    const centralDir = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(files.length, 8);
    eocd.writeUInt16LE(files.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDir, eocd]);
}

function verifyZipBuffer(buf) {
    if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) {
        throw new Error('Invalid ZIP magic header');
    }
    let eocdOffset = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset < 0) throw new Error('Missing EOCD record');
    const totalEntries = buf.readUInt16LE(eocdOffset + 10);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);

    let p = cdOffset;
    const names = [];
    for (let idx = 0; idx < totalEntries; idx++) {
        if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`Bad CD signature at ${p}`);
        const method = buf.readUInt16LE(p + 10);
        const compSize = buf.readUInt32LE(p + 20);
        const uncompSize = buf.readUInt32LE(p + 24);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const lfhOffset = buf.readUInt32LE(p + 42);
        const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');

        if (method !== 8) throw new Error(`Entry ${name} is not ZIP_DEFLATED (method=${method})`);
        if (name.includes('\\') || name.startsWith('./') || name.startsWith('OrionWeb/')) {
            throw new Error(`Invalid entry path: ${name}`);
        }
        const lfhNameLen = buf.readUInt16LE(lfhOffset + 26);
        const lfhExtraLen = buf.readUInt16LE(lfhOffset + 28);
        const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
        const inflated = zlib.inflateRawSync(buf.slice(dataStart, dataStart + compSize));
        if (inflated.length !== uncompSize) {
            throw new Error(`Size mismatch inflating ${name}: got ${inflated.length}, expected ${uncompSize}`);
        }
        names.push({ name, method, compSize, uncompSize });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return names;
}

const files = collectFiles(sourceDir);
const zipBuffer = buildPosixZip(files);
const verified = verifyZipBuffer(zipBuffer);

if (!verified.some(e => e.name === 'index.html') || !verified.some(e => e.name === 'js/voice.js')) {
    throw new Error('bundle.zip missing required root entries (index.html / js/voice.js)');
}

fs.writeFileSync(outZipPath, zipBuffer);
const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');

console.log(`Packaged ${outZipPath}`);
console.log(`Size: ${zipBuffer.length} bytes | Entries: ${verified.length}`);
verified.forEach(e => console.log(`  [method=${e.method}] ${String(e.uncompSize).padStart(7)} -> ${String(e.compSize).padStart(7)}  ${e.name}`));
console.log(`SHA256: ${sha256}`);
