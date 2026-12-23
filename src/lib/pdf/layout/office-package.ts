/** The zip file around Word, Excel and PowerPoint documents. */
export class OfficePackage {
  private parts: [string, string | Uint8Array][] = [];

  /** Text is compressed, pictures already are. */
  file(name: string, data: string | Uint8Array) {
    this.parts.push([name, data]);
  }

  async save(mimeType: string): Promise<Blob> {
    const zip = new (await import("jszip")).default();
    // Office wants the list of parts first, and some cloud services reject entries for folders.
    const first = this.parts.filter(([name]) => name.startsWith("[")).concat(this.parts.filter(([name]) => !name.startsWith("[")));
    for (const [name, data] of first) zip.file(name, data, { createFolders: false, compression: typeof data === "string" ? "DEFLATE" : "STORE" });
    return zip.generateAsync({ type: "blob", mimeType });
  }
}
