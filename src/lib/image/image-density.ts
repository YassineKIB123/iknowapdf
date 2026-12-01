export async function setImageDensity(blob: Blob, dpi: number): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  if (blob.type === "image/jpeg") {
    // Canvas encoders usually start with JFIF. Add it if the encoder omits it.
    if (bytes.length >= 20 && view.getUint32(2) === 0xffe00010 && view.getUint32(6) === 0x4a464946) {
      view.setUint8(13, 1);
      view.setUint16(14, dpi);
      view.setUint16(16, dpi);
      return new Blob([bytes], { type: blob.type });
    }
    const jfif = Uint8Array.of(0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0, 0);
    return new Blob([bytes.slice(0, 2), jfif, bytes.slice(2)], { type: blob.type });
  }
  if (blob.type !== "image/png") return blob;
  const density = new Uint8Array(21);
  const chunk = new DataView(density.buffer);
  chunk.setUint32(0, 9);
  chunk.setUint32(4, 0x70485973); // pHYs
  chunk.setUint32(8, Math.round(dpi / 0.0254));
  chunk.setUint32(12, Math.round(dpi / 0.0254));
  density[16] = 1;
  let checksum = 0xffffffff;
  for (const byte of density.subarray(4, 17)) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ (checksum & 1 ? 0xedb88320 : 0);
  }
  chunk.setUint32(17, checksum ^ 0xffffffff);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const size = view.getUint32(offset);
    const type = view.getUint32(offset + 4);
    if (type === 0x70485973) {
      return new Blob([bytes.slice(0, offset), density, bytes.slice(offset + 12 + size)], { type: blob.type });
    }
    if (type === 0x49444154) break; // IDAT
    offset += size + 12;
  }
  return new Blob([bytes.slice(0, offset), density, bytes.slice(offset)], { type: blob.type });
}
