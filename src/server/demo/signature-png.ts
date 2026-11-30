import { deflateSync } from "node:zlib";

/**
 * A small PNG of a hand-drawn-looking signature (demo PODs). Dependency-free: draws a smooth
 * pen stroke into a greyscale bitmap and encodes it as PNG (zlib + CRC32).
 */
export function signaturePng(seedText: string, width = 320, height = 110): Uint8Array {
  const px = new Uint8Array(width * height).fill(255);
  let seed = 0;
  for (const ch of seedText) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  const plot = (x: number, y: number) => {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const xi = Math.round(x + dx);
        const yi = Math.round(y + dy);
        if (xi >= 0 && yi >= 0 && xi < width && yi < height) px[yi * width + xi] = Math.min(px[yi * width + xi]!, dx === 0 && dy === 0 ? 20 : 90);
      }
  };
  // A cursive-like stroke: sum of sines with random phases, plus loops.
  const a1 = 12 + rand() * 14;
  const f1 = 0.05 + rand() * 0.05;
  const p1 = rand() * 6;
  const a2 = 6 + rand() * 8;
  const f2 = 0.15 + rand() * 0.15;
  for (let t = 0; t < width - 40; t += 0.25) {
    const x = 20 + t;
    const y = height / 2 + a1 * Math.sin(f1 * t + p1) + a2 * Math.sin(f2 * t) * Math.cos(0.02 * t);
    plot(x + 4 * Math.sin(f2 * 2 * t), y);
  }
  // Underline flourish
  for (let t = 0; t < width * 0.6; t += 0.5) plot(30 + t, height - 18 + 3 * Math.sin(t / 15));

  // Encode: filter byte 0 per row, greyscale 8-bit.
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    raw.set(px.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr.set([8, 0, 0, 0, 0], 8); // bit depth 8, colour type 0 (greyscale)
  return concat([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
