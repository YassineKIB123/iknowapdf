/**
 * Writes JPEGs with a single gray channel. Browsers always write three color channels, which some
 * printers count as a color page.
 */

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53,
  60, 61, 54, 47, 55, 62, 63,
]);

/** The usual brightness table of the JPEG standard, at quality 90. In zigzag order, like in a file. */
const QUALITY_90 = new Uint8Array(
  [
    16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103,
    121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
  ]
    .map((_, i, table) => Math.max(1, Math.round(table[ZIGZAG[i]] / 5)))
);

const DC_COUNTS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_COUNTS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_VALUES = (
  "01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a" +
  "636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa"
)
  .match(/../g)!
  .map((pair) => parseInt(pair, 16));

/** Code and length for every value, packed as code << 5 | length. */
function codesOf(counts: number[], values: number[]): Uint32Array {
  const codes = new Uint32Array(256);
  let code = 0;
  let at = 0;
  counts.forEach((count, i) => {
    for (let k = 0; k < count; k++) codes[values[at++]] = (code++ << 5) | (i + 1);
    code <<= 1;
  });
  return codes;
}
const DC = codesOf(DC_COUNTS, DC_VALUES);
const AC = codesOf(AC_COUNTS, AC_VALUES);

/** The brightness table a JPEG was saved with, so that it can be saved again at the same quality. */
export function brightnessTable(jpeg: Uint8Array): Uint8Array | null {
  for (let at = 2; at + 4 < jpeg.length && jpeg[at] === 0xff; ) {
    const marker = jpeg[at + 1];
    const length = (jpeg[at + 2] << 8) | jpeg[at + 3];
    if (marker === 0xda) break;
    if (marker === 0xdb) {
      for (let k = at + 4; k < at + 2 + length; ) {
        const wide = jpeg[k] >> 4;
        if (!wide && (jpeg[k] & 15) === 0) return jpeg.slice(k + 1, k + 65);
        k += wide ? 129 : 65;
      }
    }
    at += 2 + length;
  }
  return null;
}

export function encodeGrayJpeg(gray: Uint8Array | Uint8ClampedArray, width: number, height: number, table: Uint8Array = QUALITY_90): Uint8Array {
  let out = new Uint8Array(Math.max(4096, (width * height) >> 2));
  let size = 0;
  const room = (more: number) => {
    if (size + more <= out.length) return;
    const larger = new Uint8Array(Math.max(out.length * 2, size + more));
    larger.set(out);
    out = larger;
  };
  const put = (...bytes: number[]) => {
    room(bytes.length);
    for (const byte of bytes) out[size++] = byte;
  };
  put(0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
  put(0xff, 0xdb, 0, 67, 0, ...table);
  put(0xff, 0xc0, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0);
  put(0xff, 0xc4, 0, 31, 0, ...DC_COUNTS, ...DC_VALUES);
  put(0xff, 0xc4, 0, 181, 0x10, ...AC_COUNTS, ...AC_VALUES);
  put(0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0);

  // The fast cosine transform of Arai, Agui and Nakajima leaves its scale factors to this table.
  const scale = [1, 1.387039845, 1.306562965, 1.175875602, 1, 0.785694958, 0.5411961, 0.275899379];
  const divide = new Float64Array(64);
  for (let i = 0; i < 64; i++) {
    const place = ZIGZAG[i];
    divide[place] = 1 / (Math.max(1, table[i]) * scale[place >> 3] * scale[place & 7] * 8);
  }

  let buffer = 0;
  let filled = 0;
  const write = (value: number, length: number) => {
    buffer = (buffer << length) | value;
    filled += length;
    while (filled >= 8) {
      const byte = (buffer >> (filled - 8)) & 255;
      out[size++] = byte;
      if (byte === 255) out[size++] = 0;
      filled -= 8;
    }
    buffer &= (1 << filled) - 1;
  };
  const writeCode = (code: number) => write(code >> 5, code & 31);
  const writeNumber = (value: number, bits: number) => write(value < 0 ? value + (1 << bits) - 1 : value, bits);

  const block = new Float64Array(64);
  const values = new Int32Array(64);
  const transform = (at: number, step: number) => {
    const [d0, d1, d2, d3, d4, d5, d6, d7] = [block[at], block[at + step], block[at + 2 * step], block[at + 3 * step], block[at + 4 * step], block[at + 5 * step], block[at + 6 * step], block[at + 7 * step]];
    const [s0, s7, s1, s6, s2, s5, s3, s4] = [d0 + d7, d0 - d7, d1 + d6, d1 - d6, d2 + d5, d2 - d5, d3 + d4, d3 - d4];
    const [e0, e3, e1, e2] = [s0 + s3, s0 - s3, s1 + s2, s1 - s2];
    block[at] = e0 + e1;
    block[at + 4 * step] = e0 - e1;
    const z1 = (e2 + e3) * 0.707106781;
    block[at + 2 * step] = e3 + z1;
    block[at + 6 * step] = e3 - z1;
    const [o0, o1, o2] = [s4 + s5, s5 + s6, s6 + s7];
    const z5 = (o0 - o2) * 0.382683433;
    const z2 = 0.5411961 * o0 + z5;
    const z4 = 1.306562965 * o2 + z5;
    const z3 = o1 * 0.707106781;
    const [z11, z13] = [s7 + z3, s7 - z3];
    block[at + 5 * step] = z13 + z2;
    block[at + 3 * step] = z13 - z2;
    block[at + step] = z11 + z4;
    block[at + 7 * step] = z11 - z4;
  };

  let before = 0;
  for (let y = 0; y < height; y += 8) {
    for (let x = 0; x < width; x += 8) {
      for (let r = 0; r < 8; r++) {
        const row = Math.min(height - 1, y + r) * width;
        for (let c = 0; c < 8; c++) block[r * 8 + c] = gray[row + Math.min(width - 1, x + c)] - 128;
      }
      for (let r = 0; r < 8; r++) transform(r * 8, 1);
      for (let c = 0; c < 8; c++) transform(c, 8);
      let last = 0;
      for (let i = 0; i < 64; i++) {
        const place = ZIGZAG[i];
        const value = Math.round(block[place] * divide[place]);
        values[i] = i ? Math.max(-1023, Math.min(1023, value)) : value;
        if (value && i) last = i;
      }
      room(600);
      const difference = values[0] - before;
      before = values[0];
      const bits = 32 - Math.clz32(Math.abs(difference));
      writeCode(DC[bits]);
      if (bits) writeNumber(difference, bits);
      let zeros = 0;
      for (let i = 1; i <= last; i++) {
        const value = values[i];
        if (!value) {
          zeros++;
          continue;
        }
        for (; zeros > 15; zeros -= 16) writeCode(AC[0xf0]);
        const length = 32 - Math.clz32(Math.abs(value));
        writeCode(AC[(zeros << 4) | length]);
        writeNumber(value, length);
        zeros = 0;
      }
      if (last < 63) writeCode(AC[0]);
    }
  }
  room(8);
  if (filled) write((1 << (8 - filled)) - 1, 8 - filled);
  put(0xff, 0xd9);
  return out.slice(0, size);
}
