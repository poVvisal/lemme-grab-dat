#!/usr/bin/env node
/**
 * Zero-dependency cross-browser MV3 extension builder & packager.
 *
 * Usage:
 *   node scripts/build.mjs                  # Build unpacked dist/chrome & dist/firefox
 *   node scripts/build.mjs --target=chrome  # Build only dist/chrome
 *   node scripts/build.mjs --target=firefox # Build only dist/firefox
 *   node scripts/build.mjs --pack           # Build unpacked + package .zip / .xpi archives
 *   node scripts/build.mjs --clean          # Remove dist/
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC_DIR = path.join(ROOT, "src");
const MANIFESTS_DIR = path.join(ROOT, "manifests");
const DIST_DIR = path.join(ROOT, "dist");

const TARGETS = {
  chrome: { ext: "zip" },
  firefox: { ext: "xpi" },
};

const MANIFEST_KEY_ORDER = [
  "manifest_version",
  "name",
  "version",
  "description",
  "minimum_chrome_version",
  "browser_specific_settings",
  "permissions",
  "action",
  "icons",
  "content_scripts",
];

// Standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function mergeManifest(base, override) {
  const merged = { ...base, ...override };
  const ordered = {};
  for (const key of MANIFEST_KEY_ORDER) {
    if (Object.hasOwn(merged, key)) {
      ordered[key] = merged[key];
    }
  }
  for (const key of Object.keys(merged)) {
    if (!Object.hasOwn(ordered, key)) {
      ordered[key] = merged[key];
    }
  }
  return ordered;
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function collectFiles(dir, baseDir = dir) {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).split(path.sep).join("/");
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

function validateManifestAssets(outDir, manifest) {
  const paths = new Set();
  if (manifest.action?.default_popup) paths.add(manifest.action.default_popup);
  for (const iconPath of Object.values(manifest.action?.default_icon ?? {})) paths.add(iconPath);
  for (const iconPath of Object.values(manifest.icons ?? {})) paths.add(iconPath);
  for (const cs of manifest.content_scripts ?? []) {
    for (const file of cs.js ?? []) paths.add(file);
    for (const file of cs.css ?? []) paths.add(file);
  }
  for (const rel of paths) {
    const full = path.join(outDir, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Manifest references missing file: ${rel}`);
    }
  }
}

function createZipArchive(sourceDir, outFile) {
  const files = collectFiles(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed DOS timestamp (2026-01-01 00:00:00) for reproducible builds
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const utf8Flag = 0x0800;

  for (const { fullPath, relPath } of files) {
    const nameBuf = Buffer.from(relPath, "utf8");
    const rawData = fs.readFileSync(fullPath);
    const deflated = deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const payload = useDeflate ? deflated : rawData;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(rawData);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);              // version needed to extract (2.0)
    localHeader.writeUInt16LE(utf8Flag, 6);        // general purpose bit flag (UTF-8)
    localHeader.writeUInt16LE(method, 8);          // compression method
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);              // extra field length

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // version made by: Unix, 2.0
    centralHeader.writeUInt16LE(20, 6);            // version needed to extract
    centralHeader.writeUInt16LE(utf8Flag, 8);      // general purpose bit flag (UTF-8)
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);            // extra field length
    centralHeader.writeUInt16LE(0, 32);            // file comment length
    centralHeader.writeUInt16LE(0, 34);            // disk number start
    centralHeader.writeUInt16LE(0, 36);            // internal file attributes
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external file attributes (regular file 0644)
    centralHeader.writeUInt32LE(offset, 42);       // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirSize = centralParts.reduce((sum, buf) => sum + buf.length, 0);

  // End of central directory record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);                        // number of this disk
  eocd.writeUInt16LE(0, 6);                        // disk where central directory starts
  eocd.writeUInt16LE(files.length, 8);             // entries on this disk
  eocd.writeUInt16LE(files.length, 10);            // total entries
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);                  // offset of start of central directory
  eocd.writeUInt16LE(0, 20);                       // comment length

  fs.writeFileSync(outFile, Buffer.concat([...localParts, ...centralParts, eocd]));
}

function parseArgs(argv) {
  let cleanOnly = false;
  let pack = false;
  const selectedTargets = [];

  for (const arg of argv) {
    if (arg === "--clean") {
      cleanOnly = true;
    } else if (arg === "--pack") {
      pack = true;
    } else if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (!Object.hasOwn(TARGETS, value)) {
        throw new Error(`Unknown target "${value}". Valid targets: ${Object.keys(TARGETS).join(", ")}`);
      }
      selectedTargets.push(value);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    cleanOnly,
    pack,
    targets: selectedTargets.length > 0 ? selectedTargets : Object.keys(TARGETS),
  };
}

function main() {
  const { cleanOnly, pack, targets } = parseArgs(process.argv.slice(2));

  if (cleanOnly) {
    fs.rmSync(DIST_DIR, { recursive: true, force: true });
    console.log("Cleaned dist/");
    return;
  }

  const pkg = readJson(path.join(ROOT, "package.json"));
  const baseManifest = readJson(path.join(MANIFESTS_DIR, "base.json"));
  fs.mkdirSync(DIST_DIR, { recursive: true });

  for (const target of targets) {
    const outDir = path.join(DIST_DIR, target);
    fs.rmSync(outDir, { recursive: true, force: true });
    copyDir(SRC_DIR, outDir);

    const targetOverride = readJson(path.join(MANIFESTS_DIR, `${target}.json`));
    const manifest = mergeManifest(baseManifest, targetOverride);
    fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    validateManifestAssets(outDir, manifest);
    console.log(`Built ${path.relative(ROOT, outDir)}/ (v${manifest.version})`);

    if (pack) {
      const { ext } = TARGETS[target];
      const archiveName = `${pkg.name}-v${manifest.version}-${target}.${ext}`;
      const archivePath = path.join(DIST_DIR, archiveName);
      createZipArchive(outDir, archivePath);
      const sizeKb = (fs.statSync(archivePath).size / 1024).toFixed(1);
      console.log(`Packed ${path.relative(ROOT, archivePath)} (${sizeKb} KB)`);
    }
  }
}

try {
  main();
} catch (error) {
  console.error(`Build failed: ${error.message}`);
  process.exit(1);
}
