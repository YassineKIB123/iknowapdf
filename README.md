# iKnowAPDF

[![CI](https://github.com/YassineKIB123/iknowapdf/actions/workflows/ci.yml/badge.svg)](https://github.com/YassineKIB123/iknowapdf/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Free PDF and image tools that run entirely in your browser. Your files are never uploaded to a server.

Live site: https://iknowapdf.lol

Most free PDF sites upload your document to their server to process it. That is a problem for contracts, IDs, medical records and bank statements. iKnowAPDF does every operation locally with WebAssembly and JavaScript, so the file stays on your device. Because the code is open, anyone can check that claim instead of trusting it.

## Tools

| Tool | Path | What it does |
| --- | --- | --- |
| Compress PDF | `/tools/compress-pdf` | Lossless packing plus image downsampling, presets or your own quality and size, before/after view. Text stays selectable |
| Merge PDF | `/tools/merge-pdf` | Combine PDFs and pictures in any order, all pages or a range of each, bookmarks and form fields included |
| Split PDF | `/tools/split-pdf` | Pick pages visually or by range (`1-3, 5`), or split by page count, bookmark or file size |
| Rotate PDF | `/tools/rotate-pdf` | Rotate single pages or all pages |
| Organize PDF | `/tools/organize-pdf` | Reorder, rotate, duplicate and delete pages, add blank pages or other files, extract selected pages |
| Edit PDF | `/tools/edit-pdf` | Change existing text, add text, images, shapes, highlights and whiteout |
| Sign PDF | `/tools/sign-pdf` | Drawn, typed or image signatures, initials, text, dates and check marks, on one or all pages |
| Watermark PDF | `/tools/watermark-pdf` | Text or logo watermarks and page numbers |
| Add page numbers | `/tools/add-page-numbers` | Position, style, first number, page ranges, Bates numbers |
| Crop PDF | `/tools/crop-pdf` | Crop with a box or trim white margins, optionally deleting what is cut off |
| Protect PDF | `/tools/protect-pdf` | Password with AES-256, or block printing, copying and editing |
| Unlock PDF | `/tools/unlock-pdf` | Remove owner restrictions with qpdf (WebAssembly) |
| Redact PDF | `/tools/redact-pdf` | Black out words, pictures and areas, removed from the file and checked |
| Compare PDF | `/tools/compare-pdf` | Word changes and visual differences between two versions |
| OCR PDF | `/tools/ocr-pdf` | Searchable text layer for scanned pages |
| Flatten PDF | `/tools/flatten-pdf` | Form fields, comments and stamps become part of the page |
| Grayscale PDF | `/tools/grayscale-pdf` | Colors to gray, text stays text |
| Repair PDF | `/tools/repair-pdf` | Rebuild PDFs that don't open, find lost pages |
| Extract images | `/tools/extract-images` | Pictures inside a PDF in original quality |
| Sanitize PDF | `/tools/sanitize-pdf` | Inspect and strip hidden metadata |
| Scan to PDF | `/tools/scan` | Camera capture, edge detection, perspective correction |
| Convert | `/tools/convert` | Word, Excel, PowerPoint, CSV, text and images to and from PDF, several files at once, with OCR for scanned pages |
| Images to PDF | `/tools/images-to-pdf` | JPG, PNG, WebP, HEIC and other pictures to PDF, in one file or one per picture |
| PDF to images | `/tools/pdf-to-images` | Render all or some pages to PNG or JPG at 72 to 300 dpi, single files or ZIP |
| Image to text (OCR) | `/tools/image-to-text` | Tesseract OCR in the browser |
| HEIC to JPG / PDF | `/tools/heic-to-jpg`, `/tools/heic-to-pdf` | Convert iPhone photos |
| Compress image | `/tools/compress-image` | Resize and re-encode images |
| Resize image | `/tools/resize-image` | Pixels, percent, cm or inches, many at once |
| Crop image | `/tools/crop-image` | Free or fixed shapes, exact pixels, circle |
| Convert image | `/tools/convert-image` | HEIC, WebP, AVIF, SVG and more to JPG, PNG, WebP or ICO |

## How it works

- Next.js 16 static export (`out/`), no backend for file processing.
- PDF work: [pdf-lib](https://github.com/Hopding/pdf-lib) for editing, [PDF.js](https://github.com/mozilla/pdf.js) for rendering, [qpdf](https://github.com/qpdf/qpdf) compiled to WebAssembly for passwords and repair.
- OCR: [Tesseract](https://github.com/tesseract-ocr/tesseract) WebAssembly build, self-hosted in `public/tesseract`.
- Office formats: own readers and writers in `src/lib/pdf/office` and `src/lib/pdf/layout`, on top of `jszip` and `xlsx`.
- Hosting: Cloudflare Workers static assets (`wrangler.jsonc`). The only Worker route is `/rx/*`, an analytics proxy.

### Check it yourself

Open DevTools, go to the Network tab, and run any tool. You will see the page load its scripts and WebAssembly files, and no request that carries your document.

### Analytics

The site uses PostHog for page views and session replays (`public/ph.js`). No cookies. On the tool pages, replays mask all text and inputs, and anything that looks like a file name. File contents are never sent. See the privacy page on the site.

## Run it locally

Use Node.js 22.13 or later in the Node.js 22 series to match CI.

```bash
npm ci
npm run dev      # http://localhost:3000
npm run build    # static export to out/
```

## Contributing

Bug reports and pull requests are welcome. Accessibility fixes, translations, and reproducible tool bugs are good places to start.

- [Contribution guide](CONTRIBUTING.md) for setup, bug reports, and pull requests.
- [Open issues](https://github.com/YassineKIB123/iknowapdf/issues) for work already on the roadmap.
- [Code of conduct](CODE_OF_CONDUCT.md) and [private security reporting](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).
