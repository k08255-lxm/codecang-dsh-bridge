#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = path.join(root, 'dist');
const out = path.join(root, 'release-out');
const hash = b => createHash('sha256').update(b).digest('hex');

function walkFiles(dir, base = dir, acc = []) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, item.name);
    if (item.isSymbolicLink()) throw Error('Refusing symlink: ' + full);
    if (item.isDirectory()) walkFiles(full, base, acc);
    else if (item.isFile()) acc.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return acc;
}
function oct(buf, off, len, val) {
  buf.write(Math.max(0, Number(val) || 0).toString(8).padStart(len - 1, '0'), off, len - 1, 'ascii');
  buf[off + len - 1] = 0;
}
function headerFor(rel, size, type = '0') {
  const h = Buffer.alloc(512, 0);
  const nameBuf = Buffer.from(rel, 'utf8');
  let namePart = nameBuf, prefixPart = Buffer.alloc(0);
  if (nameBuf.length > 100) {
    const slash = rel.lastIndexOf('/');
    if (slash > 0) {
      const p = Buffer.from(rel.slice(0, slash), 'utf8'), n = Buffer.from(rel.slice(slash + 1), 'utf8');
      if (p.length <= 155 && n.length <= 100) { prefixPart = p; namePart = n; }
    }
  }
  if (namePart.length > 100) return null;
  namePart.copy(h, 0);
  oct(h, 100, 8, 0o644); oct(h, 108, 8, 0); oct(h, 116, 8, 0);
  oct(h, 124, 12, size); oct(h, 136, 12, 0);
  h.fill(0x20, 148, 156);
  h.write(type, 156, 1, 'ascii');
  h.write('ustar\0', 257, 6, 'ascii');
  h.write('00', 263, 2, 'ascii');
  if (prefixPart.length) prefixPart.copy(h, 345);
  let sum = 0; for (let i = 0; i < 512; i++) sum += h[i];
  h.write(sum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
  h[154] = 0; h[155] = 0x20;
  return h;
}
function paxFor(rel) {
  const body = ' path=' + rel + '\n';
  let len = Buffer.byteLength(body) + 1;
  while (Buffer.byteLength(len + body) !== len) len = Buffer.byteLength(len + body);
  const data = Buffer.from(len + body, 'utf8');
  const pad = (512 - (data.length % 512)) % 512;
  return Buffer.concat([headerFor('PaxHeaders/' + hash(rel).slice(0, 16), data.length, 'x'), data, Buffer.alloc(pad)]);
}
function pack(dir) {
  const chunks = [];
  for (const rel of walkFiles(dir)) {
    const data = fs.readFileSync(path.join(dir, rel));
    let h = headerFor(rel, data.length);
    if (!h) { chunks.push(paxFor(rel)); h = headerFor('entry-' + hash(rel).slice(0, 24), data.length); }
    chunks.push(h, data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9, mtime: 0 });
}

execFileSync(process.execPath, [path.join(root, 'build.mjs'), '--bundle'], { cwd: root, stdio: 'inherit' });
const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const archiveName = 'codex-light-dsh-bridge-' + manifest.version + '.tar.gz';
const archiveBytes = pack(dist);
const sha256 = hash(archiveBytes);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, archiveName), archiveBytes);
fs.writeFileSync(path.join(out, 'SHA256SUMS.txt'), sha256 + '  ' + archiveName + '\n');
fs.writeFileSync(path.join(out, 'dsh-bridge-release.json'), JSON.stringify({
  component: manifest.component,
  version: manifest.version,
  upstreamVersion: manifest.upstreamVersion,
  bridgeContractVersion: manifest.bridgeContractVersion ?? 1,
  minAppVersion: manifest.minAppVersion ?? '1.0.1',
  dshRuntime: manifest.dshRuntime,
  archive: archiveName,
  sha256,
  size: archiveBytes.length,
  sourceSha256: manifest.sourceSha256,
  builtAt: new Date().toISOString(),
}, null, 2) + '\n');
console.log(JSON.stringify({ out, archiveName, sha256, size: archiveBytes.length, version: manifest.version }, null, 2));
