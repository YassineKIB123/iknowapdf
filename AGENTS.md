# iKnowAPDF (iknowapdf.lol)

Global rules live in `~/.claude/CLAUDE.md` / `~/.codex/AGENTS.md`. This file covers only this project. Keep CLAUDE.md and AGENTS.md in this folder identical.

Free, 100% in-browser PDF and image tools. Next.js 16 static export (`out/`) served as Cloudflare Workers static assets (`wrangler.jsonc`, worker `pdftool`). Priority is traffic, not revenue.

## Danger: read first
- **Pushing to `main` deploys the live site** (Cloudflare Workers Builds auto-deploys main). Work on a branch. Merge or push to main only when Yassine says to deploy.
- Never edit `out/` (build output). Source is in `src/`, `public/` and `scripts/`.
- Every file operation must stay client-side. Never add a server upload.

## Commands
- `npm run dev`: local dev server.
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
- Ideas not built yet: Protect PDF, searchable PDF (OCR text layer). Done 2026-11-23: `/tools/organize-pdf` (reorder/delete/extract pages, pdf-lib copyPages; closes issue #3).
- 2026-11-23: open-sourced. Repo renamed kkkkkkkk -> `YassineKIB123/iknowapdf` and made PUBLIC (MIT). Every commit is public now: never commit secrets, keys or private notes. AdSense, ad banners, ads.txt and the /pricing ad-free pass were removed (/pricing 301s to /); donations (Buy me a coffee, PayPal) stay. Header and footer link to the GitHub repo. Roadmap is in GitHub issues #2-#5. CI (`.github/workflows/ci.yml`: npm ci, lint, build) runs on every push to main and every PR since 2026-11-23. Keep it green.
- Backlinks (GitHub + Show HN, AlternativeTo, Product Hunt) are pending; ask before posting anywhere.

## Tool rules (from the 2026-11-13 review)
- pdf-lib can't decrypt. `FileDropzone` runs every PDF through `ensureUnlockedPdf` (`src/lib/pdf/pdf-utils.ts`): restricted files are unlocked with qpdf, files that need a password are refused. Only Unlock PDF passes `skipPdfUnlock`. Don't load user PDFs another way.
- Pages can have `/Rotate`. To draw on a page where the user sees it, use `getVisualPageSize` and `visualToPagePoint` (same file), not `page.getSize()` alone.
- Images to PDF never crops (A4 with no margin fits the whole image). JPEGs with EXIF rotation go through the canvas path.
- The PDF editor overlays additive changes on the original PDF page. Replacements rebuild the edited page and include a selectable text layer for characters supported by the PDF font. Whiteout pages are flattened without a text layer.
- PDF to Word/Text/Excel (2026-11-30) read text through `src/lib/pdf/pdf-text.ts`: glyphs joined by spacing, right-to-left lines put back in reading order (Word paragraphs get `bidirectional`), lines merged into paragraphs. Pages whose text layer is gibberish (fonts with no Unicode map, e.g. TeX/Omega Arabic, Kruti Dev Hindi; detector in `text-quality.ts`) or that are only an image are OCR'd with the self-hosted Tesseract (language guessed from font names, leaked characters and the browser, or picked by the user). Image to Text uses the same detector. OCR'd text is set at 11 pt with no heading guesses (OCR sizes are too noisy).
- Word export uses `src/lib/pdf/pdf-page-graphics.ts` for image regions and ruled grids, then `pdf-to-word.ts` for native Word sections, columns, tables and images. It OCRs large scan regions and filters overlapping text. Excel reuses ruled-grid detection and writes numeric cells for unambiguous table values.
- Merge, Split and Organize use `src/lib/pdf/pdf-page-selection.ts` to preserve AcroForms, including shared widgets and same-named fields from separate files.
- Sanitize PDF loads with `updateMetadata: false` and uses the existing qpdf engine to discard detached metadata objects after removing the selected entries. Preserve the original document graph so fillable forms and links survive when requested.
- `src/components/common/ContactForm.tsx` is not used anywhere; the contact page is a mailto link.

## Analytics (PostHog, added 2026-11-12)
- `ph.js` (served at `/ph.js`, loaded with `defer` in every page head) loads PostHog US Cloud after the page is idle. One PostHog project covers ytune.me, pinotto.vip and iknowapdf.lol (filter by `$host`). The same `ph.js` is in all three sites: change one, copy it to the other two.
- No cookies (localStorage only). Replays mask all inputs, file names, data:/blob: images, canvas and embeds; on iknowapdf.lol they also mask all page text. Skipped on localhost unless the URL has `?ph_local=1`. Headless browsers are dropped as bots.
- Ad-blocker proxy (2026-11-13): on iknowapdf.lol and msgsaver.com, `ph.js` sends everything to `/rx/*` on the same domain. `worker/index.js` (wrangler.jsonc `main`, `assets.run_worker_first: ["/rx/*"]`) forwards `/rx/static/*` and `/rx/array/*` to us-assets.i.posthog.com and the rest to us.i.posthog.com, with the visitor IP in X-Forwarded-For. Every other request is a plain static asset. ytune.me and pinotto.vip use the same proxy as a Pages Function (`functions/rx/[[path]].js`) since 2026-11-13. Local test: `npx wrangler dev` after `npm run build`, open `/?ph_local=1&ph_proxy=1`.
- Recorder rename (2026-11-13): EasyPrivacy (Brave, uBlock) blocks `/posthog-recorder.js` on every domain, so replays stayed at `lazy_loading`. The worker rewrites `"script":"posthog-recorder"` to `lib-rr` in `/rx/array/*/config(.js)` and `/rx/flags`, and maps `/rx/static/[<ver>/]lib-rr.js` back to the real file. Keep this in msgsaver-web/_worker.js too (same code).
- The privacy page describes PostHog. Keep it in sync if the tracking changes.
