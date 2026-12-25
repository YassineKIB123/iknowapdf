// Cluster 4: Advanced Formatting, Extraction & Archival Engineering

export const cluster4Articles = [
  {
    slug: "convert-pdf-to-pdfa-archival-standard",
    title: "PDF/A-1b & PDF/A-2b Explained: A Practical Guide to Archival PDFs",
    seoTitle: "PDF/A-1b & PDF/A-2b Explained: Archival PDF Guide",
    description: "What PDF/A (ISO 19005) requires — embedded fonts, color output intents, no encryption or scripts — and how to create and validate a compliant archival file.",
    category: "archiving",
    tags: ["PDF/A", "Archiving", "ISO 19005", "Legal Compliance"],
    publishedAt: "2026-10-25",
    updatedAt: "2026-12-23",
    authorId: "yassine-k",
    toolCta: {
      toolId: "sanitize",
      title: "Prepare a PDF for Archiving",
      description: "Flatten form fields and clear old revisions and metadata in your browser before converting the file to PDF/A with a dedicated tool.",
      buttonText: "Open PDF Sanitizer",
      href: "/tools/sanitize-pdf",
      highlightText: "No uploads"
    },
    blocks: [
      {
        type: "paragraph",
        text: "It is easy to assume any PDF will open fine in 20 years. Ordinary PDFs, however, can depend on fonts that aren't embedded, external links, scripts, or device-dependent colors. PDF/A (ISO 19005) is a restricted version of PDF designed for long-term preservation: everything needed to display the document must be inside the file."
      },
      {
        type: "heading2",
        id: "understanding-pdfa-flavors",
        text: "Understanding the PDF/A Parts"
      },
      {
        type: "list",
        ordered: false,
        items: [
          "PDF/A-1 (ISO 19005-1, based on PDF 1.4): The original standard. Level 'b' (basic) requires reliable visual reproduction; level 'a' (accessible) additionally requires tagged structure and Unicode text mapping.",
          "PDF/A-2 (ISO 19005-2, based on PDF 1.7): Allows JPEG 2000 compression, transparency, layers, and embedding other PDF/A files.",
          "PDF/A-3 (ISO 19005-3): Like PDF/A-2 but allows embedding arbitrary files such as XML or CSV — used by e-invoicing formats like ZUGFeRD / Factur-X."
        ]
      },
      {
        type: "heading2",
        id: "mandatory-conversion-requirements",
        text: "Key Requirements Under ISO 19005"
      },
      {
        type: "paragraph",
        text: "To be valid PDF/A, a file must embed all fonts it uses, include an output intent with an ICC color profile (or use only device-independent colors), carry XMP metadata that declares the PDF/A part and conformance level, and avoid features that can't be preserved — JavaScript, audio/video, external content and encryption are not allowed."
      },
      {
        type: "heading3",
        id: "output-intent-inspection",
        text: "Anatomy of a PDF/A OutputIntent Dictionary"
      },
      {
        type: "code",
        title: "OutputIntent Dictionary for PDF/A-1b",
        language: "pdf",
        code: `% Output intent referencing an embedded sRGB ICC profile
12 0 obj
<<
  /Type /OutputIntent
  /S /GTS_PDFA1
  /OutputCondition (sRGB IEC61966-2.1)
  /OutputConditionIdentifier (sRGB IEC61966-2.1)
  /RegistryName (http://www.color.org)
  /Info (sRGB IEC61966-2.1)
  /DestOutputProfile 15 0 R
>>
endobj`
      },
      {
        type: "callout",
        variant: "info",
        title: "Who Requires PDF/A?",
        text: "Many archives, public administrations and some court e-filing systems require or recommend PDF/A for records that must be kept long-term. Requirements differ, so check the exact part and level (for example PDF/A-1b or PDF/A-2b) your recipient asks for."
      },
      {
        type: "callout",
        variant: "warning",
        title: "The 'Flattened PDF' Option Is Not PDF/A",
        text: "The 'Flattened PDF' option in iKnowAPDF's converter makes filled form fields part of the page. It does not embed fonts or color profiles or write PDF/A identification metadata, so its output is not PDF/A. Use a dedicated tool for real PDF/A output."
      },
      {
        type: "heading2",
        id: "how-to-create-pdfa",
        text: "How to Create a Valid PDF/A File"
      },
      {
        type: "step",
        number: 1,
        title: "Prepare the Document",
        text: "Flatten any form fields and remove old revisions and metadata with the [PDF Sanitizer](/tools/sanitize-pdf), so only the final content remains."
      },
      {
        type: "step",
        number: 2,
        title: "Export or Convert to PDF/A",
        text: "If you have the source document, export directly to PDF/A from Microsoft Word (Save as PDF → Options → 'PDF/A compliant') or LibreOffice (Export as PDF → 'Archive (PDF/A)'). For existing PDFs, tools such as Adobe Acrobat Pro or Ghostscript can convert them."
      },
      {
        type: "step",
        number: 3,
        title: "Validate the Result",
        text: "Check the file with the free, open-source veraPDF validator or Acrobat's Preflight. Only a passing validation report shows the file actually conforms."
      },
      {
        type: "toolCta",
        toolId: "sanitize"
      },
      {
        type: "faq",
        items: [
          {
            question: "Can an encrypted PDF be PDF/A compliant?",
            answer: "No. ISO 19005 doesn't allow encryption, so future readers are never locked out by a password or an obsolete cipher."
          },
          {
            question: "Why does PDF/A-1 not allow transparency?",
            answer: "PDF/A-1 is based on PDF 1.4 and prohibits transparency to keep rendering predictable, so transparent objects must be flattened. PDF/A-2 and later allow transparency."
          },
          {
            question: "How do I verify that a file is really PDF/A?",
            answer: "Validate it with veraPDF (free and open source) or Acrobat Preflight. A file that merely claims to be PDF/A in its metadata isn't necessarily compliant."
          },
          {
            question: "Does converting to PDF/A change the layout?",
            answer: "Normally the visible layout stays the same. Converters may substitute fonts that can't be embedded or flatten transparency, so compare the result with the original."
          }
        ]
      }
    ],
    relatedSlugs: [
      "flatten-interactive-pdf-form-fields",
      "merge-pdf-preserve-bookmarks-form-fields",
      "sanitize-pdf-metadata-redaction"
    ]
  },
  {
    slug: "client-side-ocr-scanned-pdf-text-extraction",
    title: "OCR for Scanned PDFs: How Text Recognition Works and How to Keep Documents Private",
    seoTitle: "OCR for Scanned PDFs: How It Works & Privacy Tips",
    description: "How OCR turns scanned pages into searchable text, how invisible text layers work in PDFs, and how to run OCR without exposing sensitive documents.",
    category: "archiving",
    tags: ["OCR", "Scanned PDF", "Tesseract", "Searchable PDF"],
    publishedAt: "2026-10-25",
    updatedAt: "2026-12-25",
    authorId: "yassine-k",
    toolCta: {
      toolId: "ocrPdf",
      title: "Make a Scanned PDF Searchable",
      description: "Recognize the text of a scan in your browser and get the same PDF back, with words you can search, select and copy.",
      buttonText: "Open OCR PDF",
      href: "/tools/ocr-pdf",
      highlightText: "No uploads"
    },
    blocks: [
      {
        type: "paragraph",
        text: "Optical Character Recognition (OCR) turns pictures of text — scans, phone photos, faxes — into real, searchable text. It is the backbone of paperless workflows. It also raises a privacy question: many online OCR services require you to upload tax returns, medical bills or bank letters to their servers. This guide explains how OCR works and how to pick an approach that fits how sensitive your documents are."
      },
      {
        type: "callout",
        variant: "info",
        title: "Does iKnowAPDF Do OCR?",
        text: "Yes, inside your browser with Tesseract, so the file is never uploaded. [OCR PDF](/tools/ocr-pdf) turns a scan into a searchable PDF that looks the same. [Image to Text (OCR)](/tools/image-to-text) gives you the plain text of images, screenshots and scanned PDFs to copy or save."
      },
      {
        type: "heading2",
        id: "how-in-browser-ocr-works",
        text: "How OCR Works"
      },
      {
        type: "paragraph",
        text: "An OCR engine such as the open-source Tesseract typically cleans up the image (deskewing and thresholding it to black and white), finds lines and words, then recognizes characters with a trained model. Tesseract has also been compiled to WebAssembly (tesseract.js), so OCR can run entirely inside a browser tab — slower than a native app, but without uploading the file."
      },
      {
        type: "heading3",
        id: "invisible-text-layer-code",
        text: "How Searchable PDFs Hide Text Behind the Image (Render Mode 3 Tr)"
      },
      {
        type: "code",
        title: "Invisible Text Layer in a Searchable PDF",
        language: "pdf",
        code: `% Invisible text placed behind the scanned page image
BT
  /F1 10 Tf
  3 Tr          % 3 Tr = neither fill nor stroke (invisible text)
  1 0 0 1 72 710 Tm
  (INVOICE #94821 - TOTAL AMOUNT DUE: $4,850.00) Tj
ET`
      },
      {
        type: "callout",
        variant: "tip",
        title: "Why the Scan Looks Unchanged",
        text: "A 'searchable PDF' keeps the original page image and adds the recognized text invisibly behind it. You see the real scan, but you can search, select and copy the words."
      },
      {
        type: "heading2",
        id: "private-ocr-options",
        text: "Private Ways to OCR Sensitive Documents"
      },
      {
        type: "list",
        ordered: false,
        items: [
          "Built into your devices: Recent versions of iOS, macOS (Live Text), Android and Windows (Snipping Tool's text actions) can recognize text in images on-device.",
          "In the browser: [OCR PDF](/tools/ocr-pdf) adds the searchable text layer on your own device, with nothing to install. A long document takes a few minutes.",
          "Desktop software: OCRmyPDF (free, uses Tesseract) adds a searchable text layer to existing PDFs on your own computer; Adobe Acrobat and other desktop editors also include OCR.",
          "Cloud OCR: Often the most accurate on difficult scans, but it means uploading the document — read the provider's retention and training policies first."
        ]
      },
      {
        type: "heading2",
        id: "better-scans-better-ocr",
        text: "3 Steps to Get Better OCR Results"
      },
      {
        type: "step",
        number: 1,
        title: "Capture a Clean, Flat Scan",
        text: "Use the [document scanner](/tools/scan) to crop and straighten the page and apply the 'Clean B&W' filter. High contrast and straight lines matter more to OCR than raw resolution."
      },
      {
        type: "step",
        number: 2,
        title: "Run OCR with a Tool You Trust",
        text: "[OCR PDF](/tools/ocr-pdf) puts a searchable text layer into the PDF itself. If you only need the words, [Image to Text (OCR)](/tools/image-to-text) reads the page and gives you the text to copy or save."
      },
      {
        type: "step",
        number: 3,
        title: "Convert or Compress the Scan",
        text: "[PDF to Word](/pdf-to-word) reads scanned pages with OCR by itself and gives you an editable document, and [PDF to Text](/pdf-to-text) does the same for plain text. [Compress PDF](/tools/compress-pdf) makes the scan itself smaller and keeps an existing text layer."
      },
      {
        type: "toolCta",
        toolId: "ocrPdf"
      },
      {
        type: "faq",
        items: [
          {
            question: "Is on-device OCR as accurate as cloud OCR?",
            answer: "For clean, printed documents, good on-device engines are usually accurate enough for search and copy-paste. Cloud services tend to do better on handwriting, low-quality photos and complex layouts. Always proofread numbers that matter."
          },
          {
            question: "Why can't I select text in my scanned PDF?",
            answer: "Because the page is just an image. It needs OCR to add a text layer, which [OCR PDF](/tools/ocr-pdf) does in your browser. If you only need the words, [Image to Text (OCR)](/tools/image-to-text) reads them for you."
          },
          {
            question: "Which languages can OCR handle?",
            answer: "It depends on the engine. Tesseract supports more than 100 languages through downloadable language data; built-in OS features support fewer."
          },
          {
            question: "Can I get the recognized text into Word?",
            answer: "Yes. [PDF to Word](/pdf-to-word) reads scanned pages with OCR and builds the Word file directly. Check names and numbers afterwards, because OCR can misread them."
          }
        ]
      }
    ],
    relatedSlugs: [
      "convert-pdf-to-pdfa-archival-standard",
      "flatten-interactive-pdf-form-fields",
      "sanitize-pdf-metadata-redaction"
    ]
  },
  {
    slug: "merge-pdf-preserve-bookmarks-form-fields",
    title: "Merging PDFs Without Losing Bookmarks or Form Data: What to Know",
    seoTitle: "Merge PDFs Without Losing Bookmarks or Form Data",
    description: "Why bookmarks, links and fillable fields often break when PDFs are merged, and practical steps to combine documents without losing the parts you need.",
    category: "archiving",
    tags: ["Merge PDF", "Bookmarks", "AcroForm", "Combine PDF"],
    publishedAt: "2026-10-25",
    updatedAt: "2026-12-23",
    authorId: "yassine-k",
    toolCta: {
      toolId: "merge",
      title: "Merge PDF Files in Your Browser",
      description: "Combine documents in the order you choose without uploading them.",
      buttonText: "Open PDF Merger",
      href: "/tools/merge-pdf",
      highlightText: "No uploads"
    },
    blocks: [
      {
        type: "paragraph",
        text: "Combining PDFs sounds simple, yet merged files often come out with missing bookmarks, broken internal links, or form fields that behave strangely — for example, two documents that both have a field named 'ApplicantName' end up sharing one value. Here is why that happens and how to avoid it."
      },
      {
        type: "heading2",
        id: "the-mechanics-of-lossless-merging",
        text: "Three Things That Make Merging PDFs Hard"
      },
      {
        type: "list",
        ordered: false,
        items: [
          "Bookmarks (outlines): Each file's /Outlines tree points at its own pages. A merger has to copy those trees and re-point every entry at the new page objects — many tools simply drop them.",
          "Form fields: Fields live in a document-wide /AcroForm dictionary keyed by name. When two files use the same field names, merging them without renaming causes clashes.",
          "Internal links and named destinations: Links that jump to other pages must be re-mapped to the merged page order or they break."
        ]
      },
      {
        type: "heading3",
        id: "outlines-dictionary-inspection",
        text: "What a Re-Pointed Bookmark Looks Like"
      },
      {
        type: "code",
        title: "Bookmark Entry After Merging (ISO 32000-1 § 12.3.3)",
        language: "pdf",
        code: `% Bookmark whose destination now points at the merged page object
18 0 obj
<<
  /Title (Chapter 2: Financial Exhibits)
  /Parent 2 0 R
  /Next 19 0 R
  /Dest [ 35 0 R /XYZ 0 792 0 ]
>>
endobj`
      },
      {
        type: "callout",
        variant: "info",
        title: "What iKnowAPDF's Merger Keeps",
        text: "iKnowAPDF's [Merge PDF](/tools/merge-pdf) copies every page in the file order you choose and keeps bookmarks, internal links and fillable form fields. The bookmarks of each document are grouped under its file name. The steps below help you get a clean result."
      },
      {
        type: "heading2",
        id: "merge-safely-steps",
        text: "How to Merge Without Losing What Matters"
      },
      {
        type: "step",
        number: 1,
        title: "Flatten Filled Forms First",
        text: "If the values in a filled-in form should no longer change, flatten it with the [PDF Sanitizer](/tools/sanitize-pdf) so they become part of the page."
      },
      {
        type: "step",
        number: 2,
        title: "Merge in the Right Order",
        text: "Add the files to [Merge PDF](/tools/merge-pdf), arrange them in order, and merge. Use [Split PDF](/tools/split-pdf) first if you only need some pages of a file, or [Rotate PDF](/tools/rotate-pdf) to fix sideways pages."
      },
      {
        type: "step",
        number: 3,
        title: "Check the Bookmarks",
        text: "If navigation matters (for court bundles or long reports), give each file a clear name before you merge: that name becomes its entry in the bookmark panel. Open the merged file and click through the entries once."
      },
      {
        type: "toolCta",
        toolId: "merge"
      },
      {
        type: "faq",
        items: [
          {
            question: "Why do some merge tools drop bookmarks?",
            answer: "Copying outline trees and re-pointing every entry at new page objects takes extra work, so many simple mergers only copy pages."
          },
          {
            question: "Will merging keep digital signatures valid?",
            answer: "No. Certificate-based signatures cover the exact bytes of the original file, so any merge invalidates them. Merge first, then sign the final document."
          },
          {
            question: "Can I reorder pages from different documents?",
            answer: "Yes. Merge the files first, then drag the pages into the order you want in [Organize PDF](/tools/organize-pdf)."
          },
          {
            question: "Is there a limit on how many PDFs I can merge?",
            answer: "There is no fixed limit and no upload, but everything happens in your browser's memory, so very large sets may be slow on low-memory devices. If the result is too big to send, run it through [Compress PDF](/tools/compress-pdf)."
          }
        ]
      }
    ],
    relatedSlugs: [
      "flatten-interactive-pdf-form-fields",
      "convert-pdf-to-pdfa-archival-standard",
      "sanitize-pdf-metadata-redaction"
    ]
  },
  {
    slug: "flatten-interactive-pdf-form-fields",
    title: "How to Flatten Interactive PDF Forms into Uneditable, Read-Only Records",
    seoTitle: "Flatten PDF Form Fields into Read-Only Records",
    description: "Why the read-only flag doesn't protect a filled PDF form, and how flattening turns form fields into ordinary page content that is much harder to change.",
    category: "archiving",
    tags: ["Flatten PDF", "AcroForm", "Read Only", "Form Fields", "Sanitize PDF"],
    publishedAt: "2026-10-25",
    updatedAt: "2026-12-25",
    authorId: "yassine-k",
    toolCta: {
      toolId: "flattenPdf",
      title: "Flatten a PDF Form in Your Browser",
      description: "Make filled-in fields, comments, stamps and drawings part of the page. The text stays selectable.",
      buttonText: "Flatten a PDF",
      href: "/tools/flatten-pdf",
      highlightText: "No uploads"
    },
    blocks: [
      {
        type: "paragraph",
        text: "When you send a completed insurance claim, lease application, or tax form as an interactive PDF, the recipient can easily change your entries, clear checkboxes, or edit text. Marking fields 'read-only' doesn't really help, because anyone with a PDF editor can switch that flag off. Flattening is the usual answer."
      },
      {
        type: "heading2",
        id: "the-illusion-of-read-only",
        text: "Why the Read-Only Flag Isn't Protection"
      },
      {
        type: "paragraph",
        text: "In a PDF, form fields are widget annotations (/Widget) layered over the page. Setting a field to read-only just sets bit 1 of its field-flags value (/Ff), which tells viewers not to accept input. Any PDF editor can clear that bit and make the field editable again."
      },
      {
        type: "heading2",
        id: "how-true-flattening-locks-data",
        text: "What Flattening Does"
      },
      {
        type: "list",
        ordered: false,
        items: [
          "Draws each field's current appearance (its /AP stream) — the text, checkmark or signature you see — onto the page itself.",
          "Removes the interactive fields, so there is nothing left to type into or toggle.",
          "Keeps text as vector text rather than turning the page into a blurry image.",
          "Makes casual editing much harder. A flattened PDF can still be edited like any other PDF with an editor, so keep your own copy if you may need to prove what you sent."
        ]
      },
      {
        type: "heading3",
        id: "acroform-appearance-stream-code",
        text: "Before and After Flattening"
      },
      {
        type: "code",
        title: "Interactive Widget vs. Flattened Page Content",
        language: "pdf",
        code: `% Before flattening: an interactive widget annotation in /Annots
<<
  /Type /Annot
  /Subtype /Widget
  /FT /Tx
  /T (ApplicantFullName)
  /V (Sarah Jenkins)
  /AP << /N 24 0 R >>  % appearance drawn on top of the page
>>

% After flattening: the widget is gone and its appearance
% is drawn as part of the page content
BT
  /F1 12 Tf
  1 0 0 1 120 650 Tm
  (Sarah Jenkins) Tj
ET`
      },
      {
        type: "step",
        number: 1,
        title: "Open the Completed Form in Flatten PDF",
        text: "Drop your filled PDF into [Flatten PDF](/tools/flatten-pdf)."
      },
      {
        type: "step",
        number: 2,
        title: "Choose What to Flatten",
        text: "Keep form fields and comments selected, or only one of them. If you also want the author, title and other metadata removed, [Sanitize PDF](/tools/sanitize-pdf) can flatten the fields and clean the file in one go."
      },
      {
        type: "step",
        number: 3,
        title: "Download and Check",
        text: "Open the result and confirm the fields can no longer be edited and all values look right. Then [merge](/tools/merge-pdf) it with other documents or [sign](/tools/sign-pdf) it if needed."
      },
      {
        type: "toolCta",
        toolId: "flattenPdf"
      },
      {
        type: "faq",
        items: [
          {
            question: "Can a flattened PDF be unflattened?",
            answer: "Not in the sense of getting the original fields back — the values become ordinary page content. Someone could still edit that content with a PDF editor, as with any PDF."
          },
          {
            question: "Does flattening reduce file size?",
            answer: "Sometimes slightly, because field dictionaries are removed. For real size reduction, use [Compress PDF](/tools/compress-pdf)."
          },
          {
            question: "Are signatures drawn into form fields kept?",
            answer: "Signature images and text that appear in fields are kept as part of the page. Certificate-based digital signatures, however, are invalidated by any change to the file, so flatten before applying one."
          },
          {
            question: "Will form calculations still run after flattening?",
            answer: "No. Calculated fields are frozen at the values shown when you flattened the form."
          }
        ]
      }
    ],
    relatedSlugs: [
      "merge-pdf-preserve-bookmarks-form-fields",
      "convert-pdf-to-pdfa-archival-standard",
      "sanitize-pdf-metadata-redaction"
    ]
  }
];
