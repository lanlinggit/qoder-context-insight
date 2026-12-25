import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'assets');
mkdirSync(outDir, { recursive: true });

const SIZE = 64;
const SS = 4;
const BIG = SIZE * SS;

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })());
  c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'latin1');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function renderIcon({ base, accent }) {
  const baseRgb = hexToRgb(base);
  const accentRgb = hexToRgb(accent);
  const big = new Float32Array(BIG * BIG * 4);
  const cx = BIG / 2;
  const cy = BIG / 2;
  const scale = BIG / SIZE;
  const outer = 26 * scale;
  const inner = 17 * scale;
  const accentFrom = -90;
  const accentTo = 21;
  for (let y = 0; y < BIG; y++) {
    for (let x = 0; x < BIG; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.hypot(dx, dy);
      if (dist < inner || dist > outer) continue;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      let a = angle;
      while (a < -180) a += 360;
      while (a > 180) a -= 360;
      const isAccent = a >= accentFrom && a <= accentTo;
      const rgb = isAccent ? accentRgb : baseRgb;
      const idx = (y * BIG + x) * 4;
      big[idx] = rgb[0];
      big[idx + 1] = rgb[1];
      big[idx + 2] = rgb[2];
      big[idx + 3] = 255;
    }
  }
  const out = Buffer.alloc(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const idx = ((y * SS + sy) * BIG + (x * SS + sx)) * 4;
          const alpha = big[idx + 3] / 255;
          r += big[idx] * alpha;
          g += big[idx + 1] * alpha;
          b += big[idx + 2] * alpha;
          a += alpha;
        }
      }
      const count = SS * SS;
      const alphaAvg = a / count;
      const o = (y * SIZE + x) * 4;
      if (alphaAvg > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
        out[o + 3] = Math.round(alphaAvg * 255);
      }
    }
  }
  return encodePng(SIZE, SIZE, out);
}

writeFileSync(join(outDir, 'icon-light.png'), renderIcon({ base: '#334155', accent: '#3b82f6' }));
writeFileSync(join(outDir, 'icon-dark.png'), renderIcon({ base: '#e2e8f0', accent: '#60a5fa' }));
process.stdout.write('icons written\n');
