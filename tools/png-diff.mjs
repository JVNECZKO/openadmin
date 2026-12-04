// Small PNG decoder and pixel diff for visual regression (8-bit, non-interlaced).
import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG');
  let offset = 8; let width = 0; let height = 0; let depth = 0; let colorType = 0; let interlace = 0; let palette = null;
  const idat = [];
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset); const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'PLTE') palette = Buffer.from(data);
    else if (type === 'IDAT') idat.push(Buffer.from(data));
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (depth !== 8 || interlace !== 0 || ![0, 2, 3, 4, 6].includes(colorType)) throw new Error(`Unsupported PNG (depth ${depth}, type ${colorType}, interlace ${interlace})`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride); let position = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[position++]; const row = Buffer.from(raw.subarray(position, position + stride)); position += stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? row[x - channels] : 0; const up = previous[x]; const upLeft = x >= channels ? previous[x - channels] : 0;
      if (filter === 1) row[x] = (row[x] + left) & 0xff;
      else if (filter === 2) row[x] = (row[x] + up) & 0xff;
      else if (filter === 3) row[x] = (row[x] + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) {
        const p = left + up - upLeft; const pa = Math.abs(p - left); const pb = Math.abs(p - up); const pc = Math.abs(p - upLeft);
        row[x] = (row[x] + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
      } else if (filter !== 0) throw new Error(`Unsupported PNG filter ${filter}`);
    }
    for (let x = 0; x < width; x++) {
      const source = x * channels; const target = (y * width + x) * 4;
      if (colorType === 0) { out[target] = out[target + 1] = out[target + 2] = row[source]; out[target + 3] = 255; }
      else if (colorType === 2) { out[target] = row[source]; out[target + 1] = row[source + 1]; out[target + 2] = row[source + 2]; out[target + 3] = 255; }
      else if (colorType === 3) { const index = row[source] * 3; out[target] = palette?.[index] || 0; out[target + 1] = palette?.[index + 1] || 0; out[target + 2] = palette?.[index + 2] || 0; out[target + 3] = 255; }
      else if (colorType === 4) { out[target] = out[target + 1] = out[target + 2] = row[source]; out[target + 3] = row[source + 1]; }
      else { out[target] = row[source]; out[target + 1] = row[source + 1]; out[target + 2] = row[source + 2]; out[target + 3] = row[source + 3]; }
    }
    previous = row;
  }
  return { width, height, data: out };
}

export function diffPng(beforeBuffer, afterBuffer, { channelThreshold = 8 } = {}) {
  const a = decodePng(beforeBuffer); const b = decodePng(afterBuffer);
  if (a.width !== b.width || a.height !== b.height) return { width: a.width, height: a.height, changed: null, ratio: 1, maxDelta: 255, reason: 'dimensions differ', after: { width: b.width, height: b.height } };
  let changed = 0; let maxDelta = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const delta = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]), Math.abs(a.data[i + 3] - b.data[i + 3]));
    if (delta > maxDelta) maxDelta = delta;
    if (delta > channelThreshold) changed++;
  }
  return { width: a.width, height: a.height, changed, ratio: changed / (a.width * a.height), maxDelta, reason: '' };
}
