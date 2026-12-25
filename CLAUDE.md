# iKnowAPDF (iknowapdf.lol)

Global rules live in `~/.claude/CLAUDE.md` / `~/.codex/AGENTS.md`. This file covers only this project. Keep CLAUDE.md and AGENTS.md in this folder identical.

Free, 100% in-browser PDF and image tools. Next.js 16 static export (`out/`) served as Cloudflare Workers static assets (`wrangler.jsonc`, worker `pdftool`). Priority is traffic, not revenue.

## Danger: read first
- **Pushing to `main` deploys the live site** (Cloudflare Workers Builds auto-deploys main). Work on a branch. Merge or push to main only when Yassine says to deploy.
- Never edit `out/` (build output). Source is in `src/`, `public/` and `scripts/`.
- Every file operation must stay client-side. Never add a server upload.

## Commands
- `npm run dev`: local dev server. The localized pages are in `src/app/[slug]/[tool]` (the language arrives as `slug`), because Next.js allows one name per dynamic level. A second folder such as `[locale]` next to `[slug]` breaks it again. It also rewrites `next-env.d.ts` and adds a block to `AGENTS.md`: don't commit either (`git checkout -- AGENTS.md next-env.d.ts`).
- `npm run build`: builds articles, runs `next build`, then `scripts/postbuild-seo.mjs` (generates the sitemap from the built HTML, fixes `<html lang>`, prints a validation report). Read the report and fix any errors.
- `npm run seo:check`: the SEO report without writing files.
- `npm run lint`.
- After a deploy: `npm run ping:indexnow`.

## Where things are
- Tools: `src/app/tools/<tool>/`. Programmatic SEO data: `src/lib/pseo/`. Exam/visa "requirement" pages: `src/lib/pseo/requirements-data.ts` (specs change every exam season, recheck NEET/SSC/CUET/IBPS before relying on them).
- `public/_redirects`: about 285 301s from the Nov 2026 pruning (441 thin pages cut to about 198). Don't recreate pruned pages.
- Locale hubs: `/fr /es /ru /ar`. Hub page: `/pdf-tools`.

## Decisions and state (don't re-propose)
- No fake `aggregateRating` or made-up review numbers.
- Exact-KB compression (image and PDF) and its landing pages already exist.
- Done on 2026-11-05: scanner upgrade, `/tools/unlock-pdf` (qpdf WASM), `/tools/heic-to-jpg`, `/tools/heic-to-pdf`.
- `/tools/image-to-text` uses self-hosted Tesseract.js 7 with ten language packs in `public/tesseract/`. To upgrade, copy the browser script, worker and LSTM cores into a versioned folder and bump `TESS_BASE` in `src/lib/ocr/ocr.ts`. It combines selectable text with OCR on large scan regions in mixed PDFs. Output is plain text.
- Traffic review 2026-11-19: ~0 real visitors (PostHog: only one crawler, 1 pageview each, no referrers). Google: ~38 impressions in 5 weeks, home + main tools indexed but ranked 40-90; most newer pages (requirement pages, /pdf-tools, blog, /tools/image-to-text) "unknown to Google", sitemap still "pending". Cause is off-site (6-week-old .lol domain, zero backlinks, iLovePDF/Smallpdf niche), not code. Blog publish dates are now the real date (2026-10-25); never backdate content.
- Next.js builds fail with `SecurityFatalError` when the installed version has a known advisory. Bump to the patched version (16.4.6 on 2026-11-19), don't work around it.
- Added 2026-12-25: Protect, Redact, OCR, Compare, Flatten, Grayscale, Repair and Crop PDF, Add page numbers, Extract images, Resize, Crop and Convert image. Left out on purpose: web page to PDF (needs a server), validated PDF/A, certificate signatures, and thin landing pages such as /png-to-jpg. Done 2026-11-23: `/tools/organize-pdf` (reorder/delete/extract pages, pdf-lib copyPages; closes issue #3).
- 2026-11-23: open-sourced. Repo renamed kkkkkkkk -> `YassineKIB123/iknowapdf` and made PUBLIC (MIT). Every commit is public now: never commit secrets, keys or private notes. AdSense, ad banners, ads.txt and the /pricing ad-free pass were removed (/pricing 301s to /); donations (Buy me a coffee, PayPal) stay. Header and footer link to the GitHub repo. Roadmap is in GitHub issues #2-#5. CI (`.github/workflows/ci.yml`: npm ci, lint, build) runs on every push to main and every PR since 2026-11-23. Keep it green.
- Backlinks (GitHub + Show HN, AlternativeTo, Product Hunt) are pending; ask before posting anywhere.

## Tool rules (from the 2026-11-13 review)
- pdf-lib can't decrypt. `FileDropzone` runs every PDF through `ensureUnlockedPdf` (`src/lib/pdf/pdf-utils.ts`): restricted files are unlocked with qpdf, files that need a password are refused. Only Unlock PDF passes `skipPdfUnlock`. Don't load user PDFs another way.
- Pages can have `/Rotate`. To draw on a page where the user sees it, use `getVisualPageSize` and `visualToPagePoint` (same file), not `page.getSize()` alone.
- Images to PDF (`images-to-pdf.ts`, page geometry in `picture-page.ts`): never crops. JPEGs go in byte for byte, EXIF rotation is done with the drawing matrix, ICC profiles are kept. Formats PDF can't hold are drawn on a canvas (max 4000 px). HEIC to PDF and Convert use the same function.
- `src/lib/file-types.ts` says what each tool opens. The home page drop, guide buttons and file pickers use it; add a new tool there.
- File pickers: give `<input type="file">` its list through `pickerTypes()` (`FileDropzone` does). Android lists every file as soon as the list has one extension it doesn't know (.jfif, .log, .pages, .numbers), and opens the photo picker only when every entry is a picture. `convertPicker()` narrows the list per page, e.g. Word files on /word-to-pdf; dropped files are still checked against the full `accept`.
- Edit PDF (2026-12-23): `src/lib/pdf/editor/` + `src/components/tools/editor/`. It rewrites the page's own content stream: changed or deleted text and text under a whiteout is taken out, covered picture parts are erased, the rest of the page stays as it was. `save.ts` reports pages where something could only be covered. Never go back to flattening pages.
- It reads text through private pdf.js hooks, and both pdf.js files are patched. `pdf.worker.min.js`: `beginMarkedContentProps` gets a third argument with the raw `/ActualText`. `pdf.min.js`: `_scheduleNext` uses a MessageChannel, not `requestAnimationFrame`, so pages are drawn in a background tab too. pdf.js is pinned to 3.11.174; an upgrade needs both patches again and a full editor test. After changing either file raise `?v=` in `pdf-utils.ts` and `public/sw.js`, and `CACHE_VERSION`.
- PDF to Word/Excel/PowerPoint/Text (2026-12-23): `src/lib/pdf/layout/`. `read-pages.ts` reads text, pictures and lines, `page-layout.ts` finds paragraphs, columns and tables, then `word-writer.ts`, `excel-writer.ts`, `pptx-writer.ts` and `text-writer.ts` write the files. Pages whose text layer is gibberish (fonts with no Unicode map; detector in `text-quality.ts`) or that are only an image are read with the self-hosted Tesseract (`read-scan.ts`).
- Office to PDF (2026-12-23): `src/lib/pdf/office/`. Word, Excel, PowerPoint, CSV, Markdown and text are turned into HTML, laid out by the browser, and written with `pdf-writer.ts` as real text. Old .doc/.ppt/.rtf/.odt files get a message that says how to save them in the newer format. `docx`, `mammoth` and `pptxgenjs` were removed.
- Fonts for those engines are in `public/fonts/office-1` (metric-compatible with the Office fonts) and `script-1` (signatures). `_headers` caches them for a year: never change a file in place, make `office-2`.
- Merge, Split and Organize use `src/lib/pdf/pdf-page-selection.ts` (AcroForms, shared widgets, same-named fields from separate files) and `pdf-navigation.ts` (bookmarks and internal links).
- Compress (`compress-pdf.ts`): lossless pack first, then pictures scaled down (Recommended 150 DPI / 0.72, Extreme 100 DPI / 0.5). A KB target walks from 200 to 50 DPI and keeps the first result that fits. Pages become pictures only when nothing else fits, and the UI says so.
- Sign (`sign-pdf.ts`, `SignStage.tsx`, `SignatureDialog.tsx`): optional signing record page with the SHA-256 of the original. The hash of the signed file is only shown on screen, it can't be inside that file.
- Background tabs (2026-12-25): browsers stop animation frames and slow down `canvas.toBlob` and timers there. Use `canvasBlob()` and `nextTask()` from `src/lib/background.ts`, never `toBlob`, `requestAnimationFrame` or `setTimeout(0)` in the middle of a job.
- Words for one tool only go in the page with `useWords()`: `say(en, fr, es, ru, ar)`. Shared ones stay in `translations.ts`.
- The next-step links under a result carry the file to the next tool through `src/lib/handoff.ts`.
- Organize works on a list of `Sheet`s (`organize-pdf.ts`: source file, page, turn, or blank). Split by bookmark or size is planned in `split-plan.ts`.
- Shared parts for tool pages (2026-12-25): `src/components/tools/parts/`. `usePdf` + `PageView` show pages, `CropBox` is the crop frame for PDFs and pictures, `Pictures.tsx` is the list for picture tools. `src/lib/image/picture.ts` opens and saves every picture type, `render-picture.ts` and `crop-picture.ts` do the resizing, cropping and ICO files.
- New tool page: pass `howTo` to `ToolLayout` with the tool's real steps (the generic ones say "ISO-compliant document"), and add the tool to `more-tools.ts`, `moreTools` in `translations.ts`, `file-types.ts`, the home page, `/pdf-tools`, both llms files and the README.
- Protect PDF (`protect-pdf.ts`) and Repair PDF (`repair-pdf.ts`) use qpdf. Repair must get the raw file: it passes `skipPdfUnlock`, and says when a file is empty, locked, or not a PDF at all.
- Redact PDF (`redact-pdf.ts`) is built on the editor's `save.ts`: it removes, then opens the result and checks for text under the boxes. Never make it draw boxes on top only. `covered` lists pages where something could only be covered, and the page must show them.
- OCR PDF (`ocr-pdf.ts`) puts words behind the page with the ink-free font in `blank-font.ts`. Its glyph has an outline with no area, because Chrome skips single characters without any size. Arabic: Tesseract garbles numbers in right-to-left lines, so `arabic-numbers.ts` finds them and reads each one again on its own. `clean-page.ts` evens out shadows, faded print and grain before reading. Grainy pages must be read only after cleaning: the engine can hang on the raw picture.
- OCR reading order of work (`src/lib/ocr/ocr.ts`): `tables.ts` takes ruled lines out and turns light text on dark bars around, `clean-page.ts` evens out the light, the engine reads, lines that are only noise are dropped, `arabic-numbers.ts` corrects numbers, and `large-print.ts` reads big titles the engine passes over. Up to 4 engines run side by side (`enginePool`, phones 1 or 2), so read pages with `inLanes` and `session.lanes`, not in a plain loop. `tables.ts` must never touch a page without tables: the feet of serif letters and Arabic baselines look like lines at low resolution.
- Page numbers, OCR text, flattening and the comparison report write through `page-overlay.ts`, which closes the page's own graphics state first.
- Crop PDF changes the boxes only; "Also delete what is cut off" goes through the redaction engine.
- Grayscale PDF (`grayscale-pdf.ts`) rewrites colors in content streams, gradients, pictures and comments. Only meshes and function shadings get a saturation layer on top. JPEGs are written with one channel by `gray-jpeg.ts`, because the browser always writes three.
- Extract images (`extract-images.ts`) hands out JPEGs byte for byte, everything else as PNG.
- Compare PDF: `compare-text.ts` (words in reading order), `compare-look.ts` (pixels), `compare-report.ts` (PDF report).
- Scan (`src/lib/scanner/scan-page.ts`, `src/components/tools/scan/`): photos are read with their EXIF rotation and pages are rendered from the full-size photo.
- Links to tools go through `toolHref(path, locale)` in `site-index.ts`, so visitors stay in their language when that page exists.
- Header: links that don't fit wrap out of sight (one-line-high box), "All Tools" always shows. Check 768, 1024 and 1280 px in Russian after changing it; it used to scroll the page sideways.
- `public/sw.js` caches scripts. Bump `CACHE_VERSION` when a file in `public/` changes under the same name (pdf.js worker, tesseract).
- Guides and `llms.txt` / `llms-full.txt` describe how tools work in detail. When a tool changes, update them too (guide sources: `scripts/articles-cluster1..4.mjs`).
- Sanitize PDF loads with `updateMetadata: false` and uses the existing qpdf engine to discard detached metadata objects after removing the selected entries. Preserve the original document graph so fillable forms and links survive when requested.
- `src/components/common/ContactForm.tsx` is not used anywhere; the contact page is a mailto link.

## Analytics (PostHog, added 2026-11-12)
- `ph.js` (served at `/ph.js`, loaded with `defer` in every page head) loads PostHog US Cloud after the page is idle. One PostHog project covers ytune.me, pinotto.vip and iknowapdf.lol (filter by `$host`). The same `ph.js` is in all three sites: change one, copy it to the other two.
- No cookies (localStorage only). Replays mask all inputs, file names, data:/blob: images, canvas and embeds; on iknowapdf.lol they also mask all page text. Skipped on localhost unless the URL has `?ph_local=1`. Headless browsers are dropped as bots.
- Ad-blocker proxy (2026-11-13): on iknowapdf.lol and msgsaver.com, `ph.js` sends everything to `/rx/*` on the same domain. `worker/index.js` (wrangler.jsonc `main`, `assets.run_worker_first: ["/rx/*"]`) forwards `/rx/static/*` and `/rx/array/*` to us-assets.i.posthog.com and the rest to us.i.posthog.com, with the visitor IP in X-Forwarded-For. Every other request is a plain static asset. ytune.me and pinotto.vip use the same proxy as a Pages Function (`functions/rx/[[path]].js`) since 2026-11-13. Local test: `npx wrangler dev` after `npm run build`, open `/?ph_local=1&ph_proxy=1`.
- Recorder rename (2026-11-13): EasyPrivacy (Brave, uBlock) blocks `/posthog-recorder.js` on every domain, so replays stayed at `lazy_loading`. The worker rewrites `"script":"posthog-recorder"` to `lib-rr` in `/rx/array/*/config(.js)` and `/rx/flags`, and maps `/rx/static/[<ver>/]lib-rr.js` back to the real file. Keep this in msgsaver-web/_worker.js too (same code).
- The privacy page describes PostHog. Keep it in sync if the tracking changes.
