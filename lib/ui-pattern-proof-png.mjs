import { inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ ((byte & 1) ? 0xedb88320 : 0);
  return byte;
});
function crc32(bytes) {
  let state = -1;
  for (const byte of bytes) state = (state >>> 8) ^ crcTable[(state ^ byte) & 255];
  return (state ^ -1) >>> 0;
}

function paeth(left, above, diagonal) {
  const estimate = left + above - diagonal;
  const a = Math.abs(estimate - left), b = Math.abs(estimate - above), c = Math.abs(estimate - diagonal);
  return a <= b && a <= c ? left : b <= c ? above : diagonal;
}

// Exact, bounded comparison for the collector's 8-bit RGB/RGBA PNGs.
// Unknown color/profile/animation metadata, interlacing, invalid PNGs and
// unsupported formats do not qualify; callers keep the human decision.
export function exactProofCropDigest(bytes, { width, height, crop }) {
  if (!crop || ![width, height, crop.x, crop.y, crop.width, crop.height].every(Number.isSafeInteger) ||
      width < 1 || height < 1 || width * height > 16_000_000 ||
      crop.x < 0 || crop.y < 0 || crop.width < 1 || crop.height < 1 ||
      crop.x + crop.width > width || crop.y + crop.height > height ||
      bytes.length > 32_000_000 || !signature.equals(bytes.subarray(0, 8))) return null;
  let channels, ended = false, offset = 8;
  const chunks = [];
  while (offset + 12 <= bytes.length && !ended) {
    const length = bytes.readUInt32BE(offset);
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) return null;
    const type = bytes.toString('ascii', offset + 4, start);
    if (offset === 8) {
      if (type !== 'IHDR' || length !== 13 || bytes.readUInt32BE(start) !== width ||
          bytes.readUInt32BE(start + 4) !== height || bytes[start + 8] !== 8 ||
          ![2, 6].includes(bytes[start + 9]) || bytes[start + 10] || bytes[start + 11] || bytes[start + 12]) return null;
      channels = bytes[start + 9] === 2 ? 3 : 4;
    } else if (type === 'IDAT') {
      chunks.push(bytes.subarray(start, end));
    } else if (type === 'IEND' && length === 0) {
      ended = true;
    } else {
      return null;
    }
    offset = end + 4;
  }
  if (!ended || !chunks.length || offset !== bytes.length) return null;
  const compressed = Buffer.concat(chunks);
  const rowLength = width * channels;
  const length = (rowLength + 1) * height;
  let decoded;
  try {
    const result = inflateSync(compressed, { maxOutputLength: length, info: true });
    if (result.buffer.length !== length || result.engine.bytesWritten !== compressed.length) return null;
    decoded = result.buffer;
  } catch {
    return null;
  }
  const hash = createHash('sha256');
  hash.update(`rgb8:${channels}:${crop.width}:${crop.height}\n`);
  let above = Buffer.alloc(rowLength);
  let line = Buffer.alloc(rowLength);
  for (let y = 0; y < height; y++) {
    const start = y * (rowLength + 1);
    const filter = decoded[start];
    if (filter > 4) return null;
    for (let x = 0; x < rowLength; x++) {
      const left = x >= channels ? line[x - channels] : 0;
      const diagonal = x >= channels ? above[x - channels] : 0;
      const prediction = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? above[x]
        : filter === 3 ? (left + above[x]) >>> 1 : paeth(left, above[x], diagonal);
      line[x] = decoded[start + 1 + x] + prediction;
    }
    if (y >= crop.y && y < crop.y + crop.height) {
      hash.update(line.subarray(crop.x * channels, (crop.x + crop.width) * channels));
    }
    [line, above] = [above, line];
  }
  return `sha256:${hash.digest('hex')}`;
}
