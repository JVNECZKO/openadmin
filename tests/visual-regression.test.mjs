import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { decodePng, diffPng } from '../tools/png-diff.mjs';

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(width, height, rgba) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (width * 4 + 1)] = 0; rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4); }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('PNG decoder reads filters and pixel diffs', () => {
  const a = png(2, 2, Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255]));
  const b = png(2, 2, Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]));
  assert.equal(decodePng(a).width, 2);
  const diff = diffPng(a, b);
  assert.equal(diff.changed, 1);
  assert.equal(diff.ratio, 0.25);
  assert.equal(diffPng(a, a).changed, 0);
});

test('visual-regression CLI fails on changed pixels and writes a report', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path'); const { spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-visual-'));
  const before = path.join(dir, 'before'); const after = path.join(dir, 'after'); fs.mkdirSync(before); fs.mkdirSync(after);
  const a = png(2, 2, Buffer.from([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]));
  const b = png(2, 2, Buffer.from([255, 255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]));
  fs.writeFileSync(path.join(before, 'page.png'), a); fs.writeFileSync(path.join(after, 'page.png'), b);
  const result = spawnSync(process.execPath, ['tools/visual-regression.mjs', '--baseline', before, '--current', after, '--threshold', '1', '--out', path.join(dir, 'report.json'), '--html', path.join(dir, 'report.html')], { encoding: 'utf8' });
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
  assert.equal(result.status, 1);
  assert.equal(report.changed, 1);
  const html = fs.readFileSync(path.join(dir, 'report.html'), 'utf8');
  assert.match(html, /page\.png/);
  assert.match(html, /data:image\/png;base64,/);
});


test('visual-regression --update copies a new baseline explicitly', async () => {
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path'); const { spawnSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-visual-update-'));
  const baseline = path.join(dir, 'baseline'); const current = path.join(dir, 'current'); fs.mkdirSync(current);
  fs.writeFileSync(path.join(current, 'page.png'), png(1, 1, Buffer.from([0, 0, 0, 255])));
  const result = spawnSync(process.execPath, ['tools/visual-regression.mjs', '--update', '--baseline', baseline, '--current', current], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(path.join(baseline, 'page.png')), true);
});
