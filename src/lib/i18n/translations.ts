export type Language = "EN" | "FR" | "ES" | "RU" | "AR";

/** Tools of `src/components/tools/more-tools.ts`. */
export type MoreToolId =
  | "protectPdf"
  | "redactPdf"
  | "ocrPdf"
  | "comparePdf"
  | "pageNumbers"
  | "cropPdf"
  | "repairPdf"
  | "flattenPdf"
  | "grayscalePdf"
  | "extractImages"
  | "resizeImage"
  | "cropImage"
  | "convertImage";

export interface Translations {
  moreTools: Record<MoreToolId, { title: string; desc: string }>;
  site: {
    guides: string;
    relatedGuides: string;
    readGuide: string;
    suite: string;
    popularUses: string;
    allTools: string;
    compressImage: string;
    compressImageDesc: string;
    unlockPdf: string;
    heicToJpg: string;
    unlockPdfDesc: string;
    heicToJpgDesc: string;
    imageToText: string;
    imageToTextDesc: string;
    organizePdf: string;
    organizePdfDesc: string;
  };
  nav: {
    merge: string;
    split: string;
    scan: string;
    convert: string;
    edit: string;
    compress: string;
    rotate: string;
    sign: string;
    imagesToPdf: string;
    pdfToImages: string;
    watermark: string;
    sanitize: string;
    allTools: string;
    installApp: string;
    searchPlaceholder: string;
    pricing: string;
  };
  drop: {
    title: string;
    hint: string;
    button: string;
    ready: string;
    change: string;
    noTool: string;
    popular: string;
  };
  hero: {
    titleStart: string;
    titleHighlight: string;
    subtitle: string;
    searchPlaceholder: string;
  };
  filters: {
    all: string;
    popular: string;
    scan_edit: string;
    organize: string;
    convert: string;
  };
  tools: {
    scanTitle: string;
    scanDesc: string;
    compressTitle: string;
    compressDesc: string;
    signTitle: string;
    signDesc: string;
    mergeTitle: string;
    mergeDesc: string;
    convertTitle: string;
    convertDesc: string;
    splitTitle: string;
    splitDesc: string;
    rotateTitle: string;
    rotateDesc: string;
    imagesToPdfTitle: string;
    imagesToPdfDesc: string;
    pdfToImagesTitle: string;
    pdfToImagesDesc: string;
    editTitle: string;
    editDesc: string;
    watermarkTitle: string;
    watermarkDesc: string;
    sanitizeTitle: string;
    sanitizeDesc: string;
  };
  common: {
    home: string;
    tools: string;
    shareTool: string;
    copied: string;
    download: string;
    processing: string;
    clear: string;
    clearAll: string;
    remove: string;
    backToHome: string;
    originalSize: string;
    compressedSize: string;
    reduction: string;
    about: string;
    contact: string;
    privacy: string;
    terms: string;
    installModalTitle: string;
    installModalDesc: string;
    installDesktop: string;
    installDesktopDesc: string;
    installMobile: string;
    installMobileDesc: string;
    gotIt: string;
    close: string;
  };
  dropzone: {
    browseOrDrop: string;
    dropHere: string;
    supportsSingle: string;
    supportsMultiple: string;
    pasteHint: string;
    processedLocally: string;
    skipped: string;
    damaged: string;
    locked: string;
  };
  howItWorks: {
    titleTemplate: string;
    step1Title: string;
    step1Desc: string;
    step2Title: string;
    step2Desc: string;
    step3Title: string;
    step3Desc: string;
  };
  toolTrust: {
    whyChooseTemplate: string;
    whyChooseDesc: string;
    ramTitle: string;
    ramDesc: string;
    zeroWaitTitle: string;
    zeroWaitDesc: string;
    fidelityTitle: string;
    fidelityDesc: string;
  };
  faq: {
    headingTemplate: string;
    homepageHeading: string;
    homepageFaqs: Array<{ question: string; answer: string }>;
    toolFaqs: {
      qLocalProcess: string;
      aLocalProcess: string;
      qFreeNoWatermark: string;
      aFreeNoWatermark: string;
      qConfidential: string;
      aConfidential: string;
      qLimits: string;
      aLimits: string;
      qDevices: string;
      aDevices: string;
    };
  };
  toolUi: {
    compress: {
      recommended: string;
      recommendedDesc: string;
      extreme: string;
      extremeDesc: string;
      targetMissed: string;
      flattened: string;
      lossless: string;
      losslessDesc: string;
      compressBtn: string;
      downloadBtn: string;
      analyzing: string;
      optimizing: string;
    };
    merge: {
      queueTitle: string;
      queueDesc: string;
      clearAll: string;
      mergeBtn: string;
      merging: string;
      downloadBtn: string;
      addMorePrompt: string;
      readyPrompt: string;
    };
    split: {
      rangeTitle: string;
      rangeDesc: string;
      rangePlaceholder: string;
      splitBtn: string;
      extracting: string;
      page: string;
    };
    rotate: {
      rotateLeft: string;
      rotateRight: string;
      rotateAll: string;
      rotateBtn: string;
      rotating: string;
      downloadBtn: string;
    };
    scan: {
      takePhoto: string;
      takePhotoDesc: string;
      uploadImage: string;
      uploadImageDesc: string;
      exportBtn: string;
      exporting: string;
      addPage: string;
      filterClean: string;
      filterColor: string;
      filterOriginal: string;
      filterGray: string;
      cornersHint: string;
      findEdges: string;
      wholePhoto: string;
      corner: string;
      badCorners: string;
      next: string;
      working: string;
      failed: string;
      strength: string;
      lighter: string;
      darker: string;
      turn: string;
      adjust: string;
      earlier: string;
      later: string;
      backToPages: string;
      camera: string;
      cameraFailed: string;
    };
    edit: {
      text: string;
      links: string;
      forms: string;
      images: string;
      sign: string;
      whiteout: string;
      annotate: string;
      shapes: string;
      undo: string;
      redo: string;
      editText: string;
      findReplace: string;
      check: string;
      cross: string;
      dot: string;
      textField: string;
      highlight: string;
      strike: string;
      underline: string;
      freehand: string;
      rect: string;
      ellipse: string;
      line: string;
      arrow: string;
      find: string;
      replaceWith: string;
      matchCase: string;
      replaceOne: string;
      replaceAll: string;
      noMatches: string;
      reading: string;
      previous: string;
      next: string;
      zoomIn: string;
      zoomOut: string;
      previousPage: string;
      nextPage: string;
      closePdf: string;
      font: string;
      originalFont: string;
      size: string;
      color: string;
      bold: string;
      italic: string;
      thickness: string;
      move: string;
      duplicate: string;
      remove: string;
      linkAddress: string;
      typeHere: string;
      hintText: string;
      hintDraw: string;
      hintMark: string;
      hintField: string;
      hintLink: string;
      apply: string;
      opening: string;
      openFailed: string;
      needsPassword: string;
      pageFailed: string;
      saveFailed: string;
      download: string;
      saved: string;
      scanNote: string;
      coveredNote: string;
      signedNote: string;
      fieldNote: string;
      closeConfirm: string;
      badPicture: string;
    };
    sign: {
      newSignature: string;
      drawTab: string;
      typeTab: string;
      uploadTab: string;
      clearBtn: string;
      signBtn: string;
      signing: string;
      undoStroke: string;
      namePlaceholder: string;
      choosePicture: string;
      removePaper: string;
      cancel: string;
      useSignature: string;
      emptySignature: string;
      badPicture: string;
      insertSaved: string;
      forgetSaved: string;
      date: string;
      check: string;
      watermark: string;
      watermarkPlaceholder: string;
      record: string;
      recordHint: string;
      hintEmpty: string;
      hintMove: string;
      fingerprint: string;
    };
    convert: {
      convertBtn: string;
      converting: string;
      downloadBtn: string;
      chooseFormat: string;
      toPdfDesc: string;
      wordDesc: string;
      excelDesc: string;
      slidesDesc: string;
      textDesc: string;
      flatLabel: string;
      flatDesc: string;
      opening: string;
      readingPage: string;
      loadingOcr: string;
      ocrPage: string;
      writing: string;
      done: string;
      ocrNote: string;
      unreadPicture: string;
      unreadText: string;
      skippedImages: string;
      hiddenSlides: string;
      noFields: string;
      oldFormat: string;
      otherFormat: string;
      scanLanguage: string;
      detectLanguage: string;
      scanHint: string;
      cancel: string;
    };
    imagesToPdf: {
      convertBtn: string;
      converting: string;
      pageSize: string;
      fitImage: string;
      standardA4: string;
      orientation: string;
      auto: string;
      portrait: string;
      landscape: string;
      margins: string;
      none: string;
      small: string;
      large: string;
      preview: string;
      pageOf: string;
      order: string;
      opening: string;
      unreadable: string;
      shrinking: string;
      saved: string;
      under: string;
      missed: string;
    };
    pdfToImages: {
      convertBtn: string;
      converting: string;
      downloadZip: string;
      format: string;
    };
    watermark: {
      applyBtn: string;
      applying: string;
      watermarkTextLabel: string;
      pageNumbersLabel: string;
    };
    sanitize: {
      sanitizeBtn: string;
      sanitizing: string;
      cleanSuccess: string;
    };
  };
  trust: {
    title: string;
    subtitle: string;
    zeroUploads: string;
    zeroUploadsDesc: string;
    speed: string;
    speedDesc: string;
    privacy: string;
    privacyDesc: string;
    portability: string;
    portabilityDesc: string;
  };
  formats: {
    title: string;
    subtitle: string;
    badge: string;
  };
  footer: {
    desc: string;
    rights: string;
    organize: string;
    convert: string;
    editScan: string;
  };
}

export const DICTIONARY: Record<Language, Translations> = {
  EN: {
    moreTools: {
      protectPdf: { title: 'Protect PDF', desc: 'Add a password to a PDF, or block printing, copying and editing.' },
      redactPdf: { title: 'Redact PDF', desc: 'Black out names, numbers and other text so that it is really removed.' },
      ocrPdf: { title: 'OCR PDF', desc: 'Make a scanned PDF searchable, so its text can be selected and copied.' },
      comparePdf: { title: 'Compare PDF', desc: 'See what changed between two versions of a PDF.' },
      pageNumbers: { title: 'Add page numbers', desc: 'Number the pages of a PDF, with your own position, style and first number.' },
      cropPdf: { title: 'Crop PDF', desc: 'Cut the margins of PDF pages by dragging a box.' },
      repairPdf: { title: 'Repair PDF', desc: 'Rebuild a damaged PDF that won\'t open.' },
      flattenPdf: { title: 'Flatten PDF', desc: 'Make form fields, comments and stamps a fixed part of the page.' },
      grayscalePdf: { title: 'Grayscale PDF', desc: 'Turn a color PDF into black, white and gray to save ink.' },
      extractImages: { title: 'Extract images from PDF', desc: 'Save the pictures inside a PDF in their original quality.' },
      resizeImage: { title: 'Resize image', desc: 'Change the size of photos in pixels, centimeters or percent.' },
      cropImage: { title: 'Crop image', desc: 'Crop, rotate and flip a photo, or cut it into a circle.' },
      convertImage: { title: 'Convert image', desc: 'Turn HEIC, WebP, AVIF, PNG and other pictures into JPG, PNG or WebP.' },
    },
    site: {
      guides: 'Guides',
      relatedGuides: 'Related guides',
      readGuide: 'Read guide',
      suite: 'Free PDF tools',
      popularUses: 'Popular uses',
      allTools: 'All PDF tools',
      compressImage: 'Compress Image',
      compressImageDesc: "Shrink JPG, PNG, WebP and HEIC pictures to the exact size a form asks for.",
      unlockPdf: 'Unlock PDF',
      heicToJpg: 'HEIC to JPG',
      unlockPdfDesc: 'Remove a PDF password you know, or lift print and copy restrictions.',
      heicToJpgDesc: 'Convert iPhone HEIC photos to JPG, PNG or PDF in your browser.',
      imageToText: 'Image to Text (OCR)',
      imageToTextDesc: 'Extract text from images, screenshots and scanned PDFs with OCR.',
      organizePdf: 'Organize PDF',
      organizePdfDesc: 'Reorder, delete or extract PDF pages by dragging thumbnails.',
    },
  "nav": {
    "merge": "Merge PDF",
    "split": "Split PDF",
    "scan": "Scan to PDF",
    "convert": "Convert PDF",
    "edit": "Edit PDF Text",
    "compress": "Compress PDF",
    "rotate": "Rotate PDF",
    "sign": "Sign PDF",
    "imagesToPdf": "Images to PDF",
    "pdfToImages": "PDF to Images",
    "watermark": "Watermark & Numbers",
    "sanitize": "Sanitize Metadata",
    "allTools": "All Tools",
    "installApp": "Install App",
    "searchPlaceholder": "Search tools...",
    "pricing": "Pricing"
  },
  "drop": {
    "title": "Drop your file here",
    "hint": "PDF, Word, Excel, PowerPoint, text or pictures. Then pick a tool.",
    "button": "Choose files",
    "ready": "These tools can open it:",
    "change": "Change",
    "noTool": "No tool here can open these files together. Try them one at a time.",
    "popular": "Popular"
  },
  "hero": {
    "titleStart": "Every PDF Tool You Need,",
    "titleHighlight": "All in One Place",
    "subtitle": "Merge, split, scan, sign, convert, edit, and organize your PDF files with fast, easy-to-use client-side tools.",
    "searchPlaceholder": "Search all PDF tools (e.g., scan, sign, merge, word)..."
  },
  "filters": {
    "all": "All Tools",
    "popular": "Popular",
    "scan_edit": "Scanner & Edit",
    "organize": "Organize",
    "convert": "Convert"
  },
  "tools": {
    "editTitle": "Edit PDF Text",
    "editDesc": "Click any existing text in your PDF to edit, replace, whiteout, or add new text directly in your browser.",
    "scanTitle": "Scan to PDF",
    "scanDesc": "Camera capture, automatic corner detection, and B&W document enhancement.",
    "compressTitle": "Compress PDF",
    "compressDesc": "Reduce PDF file size while maintaining document clarity.",
    "signTitle": "Sign PDF",
    "signDesc": "Draw or type electronic signatures and position them anywhere on your document.",
    "mergeTitle": "Merge PDF",
    "mergeDesc": "Combine multiple PDF files into one single document with drag-and-drop order.",
    "convertTitle": "Universal Converter",
    "convertDesc": "Convert Word, Excel, PowerPoint, Text, and Images to and from PDF.",
    "splitTitle": "Split PDF",
    "splitDesc": "Extract specific page ranges, odd/even pages, or separate pages into new files.",
    "rotateTitle": "Rotate PDF",
    "rotateDesc": "Rotate individual pages or entire documents permanently with live visual preview.",
    "imagesToPdfTitle": "Images to PDF",
    "imagesToPdfDesc": "Convert JPG, PNG, and WebP collections into standard A4 or full-bleed PDFs.",
    "pdfToImagesTitle": "PDF to Images",
    "pdfToImagesDesc": "Render pages into crisp, high-resolution PNG or JPG image files.",
    "watermarkTitle": "Watermark & Page Numbers",
    "watermarkDesc": "Stamp custom diagonal text watermarks and automatic page numbering across every page.",
    "sanitizeTitle": "Sanitize PDF Metadata",
    "sanitizeDesc": "Inspect and permanently strip hidden author names, creation software, and timestamps."
  },
  "common": {
    "home": "Home",
    "tools": "Tools",
    "shareTool": "Share Tool",
    "copied": "Link Copied!",
    "download": "Download",
    "processing": "Processing...",
    "clear": "Clear",
    "clearAll": "Clear All",
    "remove": "Remove",
    "backToHome": "Back to iKnowAPDF Home",
    "originalSize": "Original Size",
    "compressedSize": "Compressed Size",
    "reduction": "Saved",
    "about": "About Us",
    "contact": "Contact Support",
    "privacy": "Privacy Policy",
    "terms": "Terms of Service",
    "installModalTitle": "Install iKnowAPDF App",
    "installModalDesc": "iKnowAPDF runs 100% locally on your computer or phone with offline access. To install:",
    "installDesktop": "Desktop (Chrome / Edge / Brave):",
    "installDesktopDesc": "Click the install monitor icon directly inside your browser address bar on the right.",
    "installMobile": "Mobile (Safari / Chrome iOS & Android):",
    "installMobileDesc": "Tap the Share button, then tap \"Add to Home Screen\".",
    "gotIt": "Got it!",
    "close": "Close"
  },
  "dropzone": {
    "browseOrDrop": "Click to browse or drop your files here",
    "dropHere": "Drop your files here...",
    "supportsSingle": "Supports a single file up to your browser memory capacity.",
    "supportsMultiple": "Supports multiple files. You can drop them together or select one by one.",
    "pasteHint": "You can also paste directly with Ctrl+V.",
    "processedLocally": "Processed locally in browser memory",
    "skipped": "Skipped {files}. This tool opens {types}.",
    "damaged": "{files} is damaged or isn't a real PDF, so it can't be opened.",
    "locked": "{files} is password-protected. Remove the password with Unlock PDF first, then add it again."
  },
  "howItWorks": {
    "titleTemplate": "How to Use {tool} in 3 Simple Steps",
    "step1Title": "1. Select or Drop Your Document",
    "step1Desc": "Drag and drop your file into the workspace above or click to browse from your device. Your file is loaded directly into local browser memory without uploading to any remote server.",
    "step2Title": "2. Customize & Preview Live",
    "step2Desc": "Configure your options, inspect pages in real time, and apply edits or optimizations instantaneously using our client-side PDF.js and HTML5 Canvas engine.",
    "step3Title": "3. Instant Watermark-Free Download",
    "step3Desc": "Export your finished, ISO-compliant document straight to your computer or smartphone storage with zero watermarks, zero sign-ups, and zero cloud retention."
  },
  "toolTrust": {
    "whyChooseTemplate": "Why Process Your Documents with iKnowAPDF's {tool}?",
    "whyChooseDesc": "Most online PDF utilities upload your private files to remote cloud servers, placing sensitive tax returns, legal contracts, bank statements, and personal IDs at risk of third-party storage or data breaches. iKnowAPDF eliminates cloud uploads entirely by running the full document processing pipeline inside your browser's sandboxed memory.",
    "ramTitle": "100% Local RAM Execution",
    "ramDesc": "Every byte of your file stays on your device. Closing or refreshing your browser tab immediately purges the document buffer from memory.",
    "zeroWaitTitle": "Zero Upload & Download Wait",
    "zeroWaitDesc": "Because files never travel across the internet to a server queue, even large multi-page PDF documents are processed in seconds.",
    "fidelityTitle": "Studio-Grade Output Fidelity",
    "fidelityDesc": "Built on ISO 32000-1 compliant PDF-Lib and PDF.js engines to preserve sharp vector typography, page geometry, and layout structure."
  },
  "faq": {
    "headingTemplate": "Frequently Asked Questions — {tool}",
    "homepageHeading": "Frequently Asked Questions",
    "homepageFaqs": [
      {
        "question": "How do your PDF tools work 100% client-side?",
        "answer": "Our tools run open-source PDF engines (pdf-lib, PDF.js) and HTML5 Canvas directly inside your browser tab. Your files are processed entirely in your computer's local memory and never transmitted over the internet to a remote server."
      },
      {
        "question": "Are my documents uploaded, tracked, or stored anywhere?",
        "answer": "Zero bytes are uploaded. We do not operate document storage servers, and there is zero cloud logging. When you close or refresh your browser tab, the document buffer is immediately purged from RAM."
      },
      {
        "question": "Is there any limit on file size or number of pages?",
        "answer": "Unlike traditional online converters that cap free users at 10 MB or 20 pages, our client-side architecture has no artificial paywalls or limits. As long as your computer or smartphone has sufficient memory, you can process files of any size."
      },
      {
        "question": "Can I use iKnowAPDF without an internet connection?",
        "answer": "Yes. Once this web app finishes loading in your browser, our offline Service Worker caches the core scripts and assets. You can disconnect your Wi-Fi and continue scanning, compressing, merging, and signing documents offline."
      },
      {
        "question": "Do you add any watermark to my exported PDF documents?",
        "answer": "Never. All tools generate clean, professional, watermark-free documents in standard ISO 32000-1 PDF format."
      }
    ],
    "toolFaqs": {
      "qLocalProcess": "How does {tool} process my files without uploading them?",
      "aLocalProcess": "Unlike traditional cloud converters that upload your private PDFs to remote servers, iKnowAPDF executes {tool} 100% locally inside your web browser using pdf-lib, PDF.js and HTML5 Canvas APIs. Your document never leaves your computer or phone.",
      "qFreeNoWatermark": "Is {tool} completely free and free of watermarks?",
      "aFreeNoWatermark": "Yes. You can use {tool} as many times as you need without creating an account, subscribing to a plan, or dealing with watermarks on your exported documents.",
      "qConfidential": "Is it safe to process confidential contracts, tax forms, or medical records?",
      "aConfidential": "Yes. Because zero bytes are transmitted over the internet, your sensitive bank statements, legal contracts, IDs, and medical records remain strictly in your device's local RAM and are immediately cleared when you close the tab.",
      "qLimits": "Are there any file size or page count limits?",
      "aLimits": "We do not impose artificial paywalls, daily queues, or page limits. As long as your device browser has available memory, you can process multi-page PDF documents of any size.",
      "qDevices": "Which devices and browsers are supported?",
      "aDevices": "iKnowAPDF works seamlessly across Windows, macOS, Linux, Chromebook, iPhone/iPad (iOS Safari), and Android (Chrome) without installing any desktop software or browser plugins."
    }
  },
  "toolUi": {
    "compress": {
      "recommended": "Recommended",
      "recommendedDesc": "Smaller pictures that still look sharp. Text, links and forms are kept",
      "extreme": "Extreme Compression",
      "extremeDesc": "Smallest file. Pictures lose some detail, text stays sharp",
      "targetMissed": "This PDF can't get under {limit} and stay readable. The smallest version is {size}. Splitting it into parts can help.",
      "flattened": "To get under this limit the pages were turned into pictures, so the text can no longer be selected or searched.",
      "lossless": "Lossless / High Quality",
      "losslessDesc": "Preserve maximum vector & image fidelity",
      "compressBtn": "Compress PDF Document",
      "downloadBtn": "Download Compressed PDF",
      "analyzing": "Analyzing PDF streams...",
      "optimizing": "Optimizing document pages..."
    },
    "merge": {
      "queueTitle": "Document Queue",
      "queueDesc": "Files are merged from top to bottom. Drag them or use the arrows to reorder.",
      "clearAll": "Clear All",
      "mergeBtn": "Merge PDFs",
      "merging": "Merging Documents...",
      "downloadBtn": "Download Merged PDF",
      "addMorePrompt": "Add at least {n} more PDF to enable merging.",
      "readyPrompt": "Ready to merge {n} PDFs into one file."
    },
    "split": {
      "rangeTitle": "Page Range or Selection",
      "rangeDesc": "Click thumbnails to toggle pages or enter page ranges manually.",
      "rangePlaceholder": "e.g., 1-3, 5, 8-10",
      "splitBtn": "Split & Download PDF",
      "extracting": "Extracting Pages...",
      "page": "Page"
    },
    "rotate": {
      "rotateLeft": "Rotate Left 90°",
      "rotateRight": "Rotate Right 90°",
      "rotateAll": "Rotate All Pages",
      "rotateBtn": "Apply Rotation",
      "rotating": "Rotating Document...",
      "downloadBtn": "Download Rotated PDF"
    },
    "scan": {
      "takePhoto": "Take Photo",
      "takePhotoDesc": "Use your phone's camera or a webcam",
      "uploadImage": "Upload Image",
      "uploadImageDesc": "Choose one or more photos: JPG, PNG, WebP or HEIC",
      "exportBtn": "Download PDF",
      "exporting": "Generating PDF...",
      "addPage": "Add Another Page",
      "filterClean": "Clean B&W",
      "filterColor": "Color Crisp",
      "filterOriginal": "Original",
      "filterGray": "Grayscale",
      "cornersHint": "Check the four corners. Drag a pin if it isn't on the corner of the page.",
      "findEdges": "Find edges",
      "wholePhoto": "Whole photo",
      "corner": "Corner",
      "badCorners": "The corners cross each other. Drag them back around the page.",
      "next": "Next",
      "working": "Working...",
      "failed": "This photo couldn't be processed. Try again or use another photo.",
      "strength": "Strength",
      "lighter": "Lighter",
      "darker": "Darker",
      "turn": "Turn",
      "adjust": "Corners",
      "earlier": "Move earlier",
      "later": "Move later",
      "backToPages": "Back to your pages ({count})",
      "camera": "Camera",
      "cameraFailed": "The camera couldn't be opened. Allow camera access in your browser, or upload a photo instead."
    },
    "edit": {
      "text": "Text",
      "links": "Links",
      "forms": "Forms",
      "images": "Images",
      "sign": "Sign",
      "whiteout": "Whiteout",
      "annotate": "Annotate",
      "shapes": "Shapes",
      "undo": "Undo",
      "redo": "Redo",
      "editText": "Edit or add text",
      "findReplace": "Find and replace",
      "check": "Check mark",
      "cross": "Cross",
      "dot": "Dot",
      "textField": "Text field",
      "highlight": "Highlight",
      "strike": "Strikethrough",
      "underline": "Underline",
      "freehand": "Draw freehand",
      "rect": "Rectangle",
      "ellipse": "Ellipse",
      "line": "Line",
      "arrow": "Arrow",
      "find": "Find",
      "replaceWith": "Replace with",
      "matchCase": "Match case",
      "replaceOne": "Replace",
      "replaceAll": "Replace all",
      "noMatches": "No matches",
      "reading": "Reading page {n} of {total}",
      "previous": "Previous match",
      "next": "Next match",
      "zoomIn": "Zoom in",
      "zoomOut": "Zoom out",
      "previousPage": "Previous page",
      "nextPage": "Next page",
      "closePdf": "Close PDF",
      "font": "Font",
      "originalFont": "Original font",
      "size": "Size",
      "color": "Color",
      "bold": "Bold",
      "italic": "Italic",
      "thickness": "Line width",
      "move": "Drag to move",
      "duplicate": "Duplicate",
      "remove": "Delete",
      "linkAddress": "Link address",
      "typeHere": "Type here",
      "hintText": "Click any text to change it. Click an empty spot to add new text.",
      "hintDraw": "Drag across the page. Click something you added to change it.",
      "hintMark": "Click where the mark should go.",
      "hintField": "Click or drag where people should type.",
      "hintLink": "Click a line of text, or drag over an area, to link it.",
      "apply": "Apply changes",
      "opening": "Opening the PDF...",
      "openFailed": "This PDF couldn't be opened.",
      "needsPassword": "This PDF needs a password to open. Remove the password with the Unlock PDF tool, then try again.",
      "pageFailed": "This page couldn't be shown. Try closing other tabs and opening the file again.",
      "saveFailed": "The PDF couldn't be saved.",
      "download": "Download again",
      "saved": "Saved as {name}.",
      "scanNote": "This page is a scan, so its text is part of the picture. You can cover it with Whiteout and type over it. To make the text searchable, use the Image to Text tool.",
      "coveredNote": "On page {pages}, part of what you removed could only be covered. It is hidden, but still in the file.",
      "signedNote": "This PDF had a digital signature. Any change makes that signature invalid.",
      "fieldNote": "These form fields couldn't be filled in: {names}.",
      "closeConfirm": "Close this PDF? Your changes haven't been saved.",
      "badPicture": "This picture couldn't be opened. Try a JPG, PNG, WebP or HEIC file."
    },
    "sign": {
      "newSignature": "New Signature",
      "drawTab": "Draw",
      "typeTab": "Type",
      "uploadTab": "Upload",
      "clearBtn": "Clear",
      "signBtn": "Sign & Download PDF",
      "signing": "Applying Signatures...",
      "undoStroke": "Undo",
      "namePlaceholder": "Your name",
      "choosePicture": "Choose a picture of your signature",
      "removePaper": "Remove the paper behind the ink",
      "cancel": "Cancel",
      "useSignature": "Use signature",
      "emptySignature": "There is nothing to use yet. Draw a little more.",
      "badPicture": "This picture couldn't be opened. Try a JPG, PNG, WebP or HEIC file.",
      "insertSaved": "Insert saved",
      "forgetSaved": "Delete the saved signature",
      "date": "Date",
      "check": "Check mark",
      "watermark": "Watermark on every page (optional)",
      "watermarkPlaceholder": "e.g. DRAFT or CONFIDENTIAL",
      "record": "Add a signing record page",
      "recordHint": "A last page with the file name, date and SHA-256 fingerprint of the original file. It is not a certificate-based signature.",
      "hintEmpty": "Add a signature, a date or a check mark to this page.",
      "hintMove": "Drag to move. Pull the corner to resize.",
      "fingerprint": "SHA-256 fingerprint of the signed file. It changes if anyone changes the file, so keep it with your copy."
    },
    "convert": {
      "convertBtn": "Convert to {format}",
      "converting": "Converting File...",
      "downloadBtn": "Download Converted File",
      "chooseFormat": "Select Target Output Format",
      "toPdfDesc": "Keeps pages, text styles, pictures, tables and charts",
      "wordDesc": "Editable text, headings, tables, columns and pictures",
      "excelDesc": "Tables in cells with real numbers and dates. Pictures are left out",
      "slidesDesc": "One slide per page with editable text boxes and pictures",
      "textDesc": "The text of every page in reading order",
      "flatLabel": "Flattened PDF",
      "flatDesc": "Filled form fields become part of the page (not certified PDF/A)",
      "opening": "Opening the file...",
      "readingPage": "Reading page {page} of {total}...",
      "loadingOcr": "Loading the OCR engine and language data... {percent}%",
      "ocrPage": "Page {page} of {total}: reading the text in the picture (OCR)...",
      "writing": "Creating the file...",
      "done": "Done. \"{name}\" is in your downloads.",
      "ocrNote": "Pages read with OCR ({languages}): {pages}. Check that text for mistakes.",
      "unreadPicture": "Pages that could not be read clearly and stay pictures: {pages}.",
      "unreadText": "Pages that could not be read clearly: {pages}. Check them against the PDF.",
      "skippedImages": "Pictures left out because browsers can't open their format (WMF, EMF or TIFF): {count}.",
      "hiddenSlides": "Hidden slides left out: {count}.",
      "noFields": "This PDF has no form fields, so nothing changed in its look.",
      "oldFormat": "Files in the old .{old} format can't be opened here. Open the file in Microsoft Office or LibreOffice, save it as .{new}, then convert that file.",
      "otherFormat": ".{ext} files can't be opened here. Save the file as .{new} in the program you made it with, then convert that file.",
      "scanLanguage": "Language of scanned pages",
      "detectLanguage": "Detect automatically",
      "scanHint": "Used to read text from scans and pictures.",
      "cancel": "Cancel"
    },
    "imagesToPdf": {
      "convertBtn": "Convert Images to PDF",
      "converting": "Building PDF...",
      "pageSize": "Page Sizing",
      "fitImage": "Fit Image Size",
      "standardA4": "Standard A4",
      "orientation": "Orientation",
      "auto": "Auto",
      "portrait": "Portrait",
      "landscape": "Landscape",
      "margins": "Margins",
      "none": "None",
      "small": "Small",
      "large": "Large",
      "preview": "Preview",
      "pageOf": "Page {n} of {total}",
      "order": "Drag the pictures into order, or use the arrows.",
      "opening": "Opening {n} of {total}…",
      "unreadable": "Couldn't open {files}. The file is damaged or isn't a picture your browser can read.",
      "shrinking": "Making picture {n} of {total} smaller to stay under {size} KB…",
      "saved": "Saved {name}. Pages: {count}. Size: {size}.",
      "under": "It is under {size} KB.",
      "missed": "This PDF couldn't get under {limit} KB. The smallest version is {size}. Try fewer pictures."
    },
    "pdfToImages": {
      "convertBtn": "Convert to Images",
      "converting": "Rendering Pages...",
      "downloadZip": "Download All as ZIP",
      "format": "Output Format"
    },
    "watermark": {
      "applyBtn": "Apply Watermark & Download",
      "applying": "Stamping Pages...",
      "watermarkTextLabel": "Watermark Text",
      "pageNumbersLabel": "Page Numbers"
    },
    "sanitize": {
      "sanitizeBtn": "Sanitize & Download PDF",
      "sanitizing": "Removing Metadata...",
      "cleanSuccess": "All hidden metadata successfully stripped!"
    }
  },
  "trust": {
    "title": "Engineered for Security, Speed, and Portability",
    "subtitle": "A self-contained client-side architecture that eliminates privacy vulnerabilities while delivering enterprise-grade performance.",
    "zeroUploads": "Zero Server Uploads",
    "zeroUploadsDesc": "Documents are parsed, edited, and rendered locally in your browser memory. Files never touch external storage.",
    "speed": "Instant Local Speed",
    "speedDesc": "Powered by in-browser PDF.js, pdf-lib and HTML5 Canvas engines. Processing begins immediately with zero queue latency.",
    "privacy": "Bank-Grade Privacy",
    "privacyDesc": "Ideal for medical, legal, and financial files where confidentiality and compliance are strictly mandatory.",
    "portability": "Cross-Platform Access",
    "portabilityDesc": "Works uniformly across modern web browsers on mobile, desktop, and tablets without requiring plugins or native app installation."
  },
  "formats": {
    "title": "Universal Document Format Support",
    "subtitle": "High-performance handling for major business and creative document standards directly inside modern web browsers.",
    "badge": "Universal Engine"
  },
  "footer": {
    "desc": "Client-side private PDF suite. Process sensitive documents in browser memory with zero server uploads and zero retention.",
    "rights": "All rights reserved. 100% Client-Side Private PDF Suite.",
    "organize": "Organize PDF",
    "convert": "Convert PDF",
    "editScan": "Edit & Scan"
  }
},
  FR: {
    moreTools: {
      protectPdf: { title: 'Protéger un PDF', desc: 'Ajoutez un mot de passe à un PDF, ou bloquez l\'impression, la copie et la modification.' },
      redactPdf: { title: 'Caviarder un PDF', desc: 'Masquez en noir des noms, des numéros ou du texte, qui sont vraiment supprimés.' },
      ocrPdf: { title: 'OCR PDF', desc: 'Rendez un PDF scanné consultable : son texte peut être sélectionné et copié.' },
      comparePdf: { title: 'Comparer des PDF', desc: 'Voyez ce qui a changé entre deux versions d\'un PDF.' },
      pageNumbers: { title: 'Numéroter les pages', desc: 'Numérotez les pages d\'un PDF, avec la position, le style et le premier numéro de votre choix.' },
      cropPdf: { title: 'Rogner un PDF', desc: 'Coupez les marges des pages d\'un PDF en déplaçant un cadre.' },
      repairPdf: { title: 'Réparer un PDF', desc: 'Reconstruisez un PDF endommagé qui ne s\'ouvre plus.' },
      flattenPdf: { title: 'Aplatir un PDF', desc: 'Intégrez définitivement à la page les champs de formulaire, commentaires et tampons.' },
      grayscalePdf: { title: 'PDF en niveaux de gris', desc: 'Passez un PDF en couleur en noir, blanc et gris pour économiser l\'encre.' },
      extractImages: { title: 'Extraire les images d\'un PDF', desc: 'Enregistrez les images d\'un PDF dans leur qualité d\'origine.' },
      resizeImage: { title: 'Redimensionner une image', desc: 'Changez la taille de vos photos en pixels, en centimètres ou en pourcentage.' },
      cropImage: { title: 'Rogner une image', desc: 'Rognez, pivotez ou retournez une photo, ou découpez-la en cercle.' },
      convertImage: { title: 'Convertir une image', desc: 'Transformez HEIC, WebP, AVIF, PNG et d\'autres images en JPG, PNG ou WebP.' },
    },
    site: {
      guides: 'Guides',
      relatedGuides: 'Guides associés',
      readGuide: 'Lire le guide',
      suite: 'Outils PDF gratuits',
      popularUses: 'Utilisations courantes',
      allTools: 'Tous les outils PDF',
      compressImage: 'Compresser une image',
      compressImageDesc: "Réduisez vos images JPG, PNG, WebP et HEIC à la taille exacte demandée par un formulaire.",
      unlockPdf: 'Déverrouiller un PDF',
      heicToJpg: 'HEIC en JPG',
      unlockPdfDesc: 'Supprimez le mot de passe d’un PDF que vous connaissez, ou levez les restrictions d’impression et de copie.',
      heicToJpgDesc: 'Convertissez les photos HEIC d’iPhone en JPG, PNG ou PDF dans votre navigateur.',
      imageToText: 'Image en texte (OCR)',
      imageToTextDesc: 'Extrayez le texte d’images, de captures d’écran et de PDF scannés grâce à l’OCR.',
      organizePdf: 'Organiser un PDF',
      organizePdfDesc: 'Réorganisez, supprimez ou extrayez des pages PDF en faisant glisser les miniatures.',
    },
  "nav": {
    "merge": "Fusionner PDF",
    "split": "Diviser PDF",
    "scan": "Numériser en PDF",
    "convert": "Convertir PDF",
    "edit": "Modifier le texte PDF",
    "compress": "Compresser PDF",
    "rotate": "Faire pivoter PDF",
    "sign": "Signer PDF",
    "imagesToPdf": "Images en PDF",
    "pdfToImages": "PDF en Images",
    "watermark": "Filigrane et numéros",
    "sanitize": "Nettoyer métadonnées",
    "allTools": "Tous les outils",
    "installApp": "Installer l'app",
    "searchPlaceholder": "Rechercher des outils...",
    "pricing": "Tarifs"
  },
  "drop": {
    "title": "Déposez votre fichier ici",
    "hint": "PDF, Word, Excel, PowerPoint, texte ou images. Choisissez ensuite un outil.",
    "button": "Choisir des fichiers",
    "ready": "Ces outils peuvent l'ouvrir :",
    "change": "Changer",
    "noTool": "Aucun outil ne peut ouvrir ces fichiers ensemble. Essayez-les un par un.",
    "popular": "Populaire"
  },
  "hero": {
    "titleStart": "Tous les outils PDF dont vous avez besoin,",
    "titleHighlight": "Au même endroit",
    "subtitle": "Fusionnez, divisez, numérisez, signez, convertissez, modifiez et organisez vos fichiers PDF avec des outils rapides 100% locaux.",
    "searchPlaceholder": "Rechercher un outil (ex: numériser, signer, fusionner, compresser)..."
  },
  "filters": {
    "all": "Tous les outils",
    "popular": "Populaires",
    "scan_edit": "Numériser & Éditer",
    "organize": "Organiser",
    "convert": "Convertir"
  },
  "tools": {
    "editTitle": "Modifier le texte PDF",
    "editDesc": "Cliquez sur n'importe quel texte existant pour modifier, remplacer ou ajouter du texte directement dans votre navigateur.",
    "scanTitle": "Numériser en PDF",
    "scanDesc": "Capture par caméra, détection automatique des bords et optimisation du document.",
    "compressTitle": "Compresser PDF",
    "compressDesc": "Réduisez la taille de vos fichiers PDF tout en préservant la netteté et la qualité du document.",
    "signTitle": "Signer PDF",
    "signDesc": "Dessinez ou tapez des signatures électroniques et positionnez-les n'importe où sur votre document.",
    "mergeTitle": "Fusionner PDF",
    "mergeDesc": "Combinez plusieurs fichiers PDF en un seul document avec réorganisation par glisser-déposer.",
    "convertTitle": "Convertisseur Universel",
    "convertDesc": "Convertissez Word, Excel, PowerPoint, texte et images vers et depuis le format PDF.",
    "splitTitle": "Diviser PDF",
    "splitDesc": "Extrayez des plages de pages spécifiques ou séparez les pages en nouveaux fichiers.",
    "rotateTitle": "Faire pivoter PDF",
    "rotateDesc": "Faites pivoter des pages individuelles ou le document entier avec aperçu en direct.",
    "imagesToPdfTitle": "Images en PDF",
    "imagesToPdfDesc": "Convertissez vos collections JPG, PNG et WebP en documents PDF propres au format A4.",
    "pdfToImagesTitle": "PDF en Images",
    "pdfToImagesDesc": "Extrayez et convertissez les pages PDF en images haute résolution PNG ou JPG.",
    "watermarkTitle": "Filigrane et numérotation",
    "watermarkDesc": "Ajoutez des filigranes personnalisés et la numérotation automatique des pages à vos documents.",
    "sanitizeTitle": "Nettoyer les métadonnées",
    "sanitizeDesc": "Supprimez l'auteur, les logiciels de création, dates et métadonnées cachées pour une confidentialité totale."
  },
  "common": {
    "home": "Accueil",
    "tools": "Outils",
    "shareTool": "Partager l'outil",
    "copied": "Lien copié !",
    "download": "Télécharger",
    "processing": "Traitement en cours...",
    "clear": "Effacer",
    "clearAll": "Tout effacer",
    "remove": "Supprimer",
    "backToHome": "Retour à l'accueil iKnowAPDF",
    "originalSize": "Taille d'origine",
    "compressedSize": "Taille compressée",
    "reduction": "Économisé",
    "about": "À propos",
    "contact": "Support technique",
    "privacy": "Confidentialité",
    "terms": "Conditions d'utilisation",
    "installModalTitle": "Installer l'application iKnowAPDF",
    "installModalDesc": "iKnowAPDF s'exécute à 100% localement sur votre ordinateur ou mobile avec accès hors ligne :",
    "installDesktop": "Ordinateur (Chrome / Edge / Brave) :",
    "installDesktopDesc": "Cliquez sur l'icône d'installation dans la barre d'adresse de votre navigateur à droite.",
    "installMobile": "Mobile (Safari / Chrome iOS et Android) :",
    "installMobileDesc": "Appuyez sur Partager, puis sur \"Sur l'écran d'accueil\".",
    "gotIt": "Compris !",
    "close": "Fermer"
  },
  "dropzone": {
    "browseOrDrop": "Cliquez pour parcourir ou déposez vos fichiers ici",
    "dropHere": "Déposez vos fichiers ici...",
    "supportsSingle": "Prend en charge un seul fichier jusqu'à la limite de la mémoire du navigateur.",
    "supportsMultiple": "Prend en charge plusieurs fichiers. Glissez-les ensemble ou sélectionnez-les un par un.",
    "pasteHint": "Vous pouvez également coller directement avec Ctrl+V.",
    "processedLocally": "Traité localement dans la mémoire du navigateur",
    "skipped": "{files} ignoré. Cet outil ouvre : {types}.",
    "damaged": "{files} est endommagé ou n'est pas un vrai PDF, il ne peut pas être ouvert.",
    "locked": "{files} est protégé par un mot de passe. Retirez-le d'abord avec Déverrouiller PDF, puis ajoutez le fichier à nouveau."
  },
  "howItWorks": {
    "titleTemplate": "Comment utiliser {tool} en 3 étapes simples",
    "step1Title": "1. Sélectionnez ou déposez votre document",
    "step1Desc": "Glissez-déposez votre fichier dans la zone ci-dessus ou parcourez votre appareil. Votre fichier est chargé directement dans la mémoire locale sans aucun envoi vers un serveur externe.",
    "step2Title": "2. Personnalisez et prévisualisez en direct",
    "step2Desc": "Configurez vos options, inspectez les pages en temps réel et appliquez vos modifications instantanément grâce à notre moteur PDF.js et Canvas HTML5.",
    "step3Title": "3. Téléchargement immédiat sans filigrane",
    "step3Desc": "Exportez votre document conforme ISO directement sur votre appareil, sans filigrane, sans inscription et sans aucune conservation dans le cloud."
  },
  "toolTrust": {
    "whyChooseTemplate": "Pourquoi traiter vos documents avec {tool} sur iKnowAPDF ?",
    "whyChooseDesc": "La plupart des outils PDF en ligne envoient vos fichiers confidentiels vers des serveurs distants, exposant vos données personnelles. iKnowAPDF supprime totalement les téléversements en exécutant l'intégralité du traitement dans la mémoire isolée de votre navigateur.",
    "ramTitle": "Exécution 100% locale en mémoire vive",
    "ramDesc": "Chaque octet de votre fichier reste sur votre appareil. Fermer ou actualiser l'onglet efface instantanément le document de la mémoire.",
    "zeroWaitTitle": "Zéro temps d'attente de téléversement",
    "zeroWaitDesc": "Comme les fichiers ne transitent pas sur internet vers une file d'attente, même les documents volumineux sont traités en quelques secondes.",
    "fidelityTitle": "Fidélité de sortie de niveau studio",
    "fidelityDesc": "Basé sur les moteurs PDF-Lib et PDF.js conformes ISO 32000-1 pour préserver la netteté des polices, la géométrie et la mise en page."
  },
  "faq": {
    "headingTemplate": "Foire aux questions — {tool}",
    "homepageHeading": "Foire aux questions",
    "homepageFaqs": [
      {
        "question": "Comment fonctionnent vos outils PDF 100% côté client ?",
        "answer": "Nos outils exécutent les fonctionnalités directement en JavaScript et HTML5 Canvas dans votre onglet. Vos fichiers sont traités exclusivement dans la mémoire locale de votre appareil sans jamais être envoyés vers un serveur."
      },
      {
        "question": "Mes documents sont-ils téléversés ou conservés quelque part ?",
        "answer": "Zéro octet n'est envoyé. Nous n'exploitons aucun serveur de stockage et ne tenons aucun journal dans le cloud. Lorsque vous fermez ou actualisez l'onglet, le document est immédiatement purgé de la RAM."
      },
      {
        "question": "Y a-t-il une limite de taille ou de nombre de pages ?",
        "answer": "Contrairement aux convertisseurs en ligne payants qui imposent des limites à 10 Mo ou 20 pages, notre architecture locale n'impose aucune restriction artificielle, dans la limite de la mémoire de votre appareil."
      },
      {
        "question": "Puis-je utiliser iKnowAPDF sans connexion internet ?",
        "answer": "Oui. Dès le chargement initial, notre Service Worker met en cache les scripts principaux. Vous pouvez couper votre connexion Wi-Fi et continuer à numériser, compresser, fusionner et signer hors ligne."
      },
      {
        "question": "Ajoutez-vous un filigrane sur mes documents exportés ?",
        "answer": "Jamais. Tous les outils génèrent des fichiers propres et professionnels, conformes à la norme ISO 32000-1, sans le moindre filigrane."
      }
    ],
    "toolFaqs": {
      "qLocalProcess": "Comment l'outil {tool} traite-t-il mes fichiers sans les envoyer sur un serveur ?",
      "aLocalProcess": "Contrairement aux convertisseurs cloud traditionnels, iKnowAPDF exécute {tool} intégralement dans votre navigateur grâce à PDF.js et HTML5 Canvas. Votre document ne quitte jamais votre ordinateur ou téléphone.",
      "qFreeNoWatermark": "Est-ce que {tool} est totalement gratuit et sans filigrane ?",
      "aFreeNoWatermark": "Oui. Vous pouvez utiliser {tool} autant de fois que nécessaire, sans créer de compte, sans abonnement et sans aucun filigrane sur vos documents finaux.",
      "qConfidential": "Est-il sûr de traiter des contrats confidentiels, déclarations fiscales ou dossiers médicaux ?",
      "aConfidential": "Oui. Étant donné qu'aucun octet ne transite sur internet, vos données sensibles restent strictement dans la mémoire vive de votre appareil et sont effacées dès la fermeture de la page.",
      "qLimits": "Existe-t-il des limites de taille de fichier ou de pages ?",
      "aLimits": "Nous n'imposons aucune barrière tarifaire ni limite journalière. Tant que votre appareil dispose de mémoire disponible, vous pouvez traiter des documents de toute taille.",
      "qDevices": "Quels appareils et navigateurs sont pris en charge ?",
      "aDevices": "iKnowAPDF fonctionne parfaitement sur Windows, macOS, Linux, Chromebook, iPhone/iPad (Safari iOS) et Android (Chrome), sans installer aucun logiciel ni extension."
    }
  },
  "toolUi": {
    "compress": {
      "recommended": "Recommandé",
      "recommendedDesc": "Images allégées mais nettes. Texte, liens et formulaires conservés",
      "extreme": "Compression maximale",
      "extremeDesc": "Fichier minimal. Les images perdent un peu de détail, le texte reste net",
      "targetMissed": "Ce PDF ne peut pas passer sous {limit} et rester lisible. La plus petite version fait {size}. Le diviser en plusieurs parties peut aider.",
      "flattened": "Pour passer sous cette limite, les pages ont été converties en images : le texte ne peut plus être sélectionné ni recherché.",
      "lossless": "Sans perte / Haute qualité",
      "losslessDesc": "Conserve la qualité maximale des images et vecteurs",
      "compressBtn": "Compresser le document PDF",
      "downloadBtn": "Télécharger le PDF compressé",
      "analyzing": "Analyse des flux du PDF...",
      "optimizing": "Optimisation des pages..."
    },
    "merge": {
      "queueTitle": "File d'attente des documents",
      "queueDesc": "Les fichiers sont fusionnés de haut en bas. Faites-les glisser ou utilisez les flèches pour les réordonner.",
      "clearAll": "Tout effacer",
      "mergeBtn": "Fusionner les PDF",
      "merging": "Fusion des documents en cours...",
      "downloadBtn": "Télécharger le PDF fusionné",
      "addMorePrompt": "Ajoutez au moins {n} autre PDF pour activer la fusion.",
      "readyPrompt": "Prêt à fusionner {n} PDF en un seul fichier."
    },
    "split": {
      "rangeTitle": "Plage de pages ou sélection",
      "rangeDesc": "Cliquez sur les miniatures ou saisissez manuellement des plages de pages.",
      "rangePlaceholder": "ex: 1-3, 5, 8-10",
      "splitBtn": "Diviser et télécharger le PDF",
      "extracting": "Extraction des pages...",
      "page": "Page"
    },
    "rotate": {
      "rotateLeft": "Pivoter à gauche 90°",
      "rotateRight": "Pivoter à droite 90°",
      "rotateAll": "Pivoter toutes les pages",
      "rotateBtn": "Appliquer la rotation",
      "rotating": "Rotation du document...",
      "downloadBtn": "Télécharger le PDF pivoté"
    },
    "scan": {
      "takePhoto": "Prendre une photo",
      "takePhotoDesc": "Avec l'appareil photo du téléphone ou une webcam",
      "uploadImage": "Importer une image",
      "uploadImageDesc": "Choisissez une ou plusieurs photos : JPG, PNG, WebP ou HEIC",
      "exportBtn": "Télécharger le PDF",
      "exporting": "Création du PDF...",
      "addPage": "Ajouter une autre page",
      "filterClean": "N&B net",
      "filterColor": "Couleur vive",
      "filterOriginal": "Original",
      "filterGray": "Niveaux de gris",
      "cornersHint": "Vérifiez les quatre coins. Faites glisser un repère s'il n'est pas sur le coin de la page.",
      "findEdges": "Trouver les bords",
      "wholePhoto": "Photo entière",
      "corner": "Coin",
      "badCorners": "Les coins se croisent. Replacez-les autour de la page.",
      "next": "Suivant",
      "working": "Traitement...",
      "failed": "Cette photo n'a pas pu être traitée. Réessayez ou utilisez une autre photo.",
      "strength": "Intensité",
      "lighter": "Plus clair",
      "darker": "Plus foncé",
      "turn": "Pivoter",
      "adjust": "Coins",
      "earlier": "Déplacer avant",
      "later": "Déplacer après",
      "backToPages": "Retour à vos pages ({count})",
      "camera": "Appareil photo",
      "cameraFailed": "L'appareil photo n'a pas pu être ouvert. Autorisez l'accès dans votre navigateur ou importez une photo."
    },
    "edit": {
      "text": "Texte",
      "links": "Liens",
      "forms": "Formulaires",
      "images": "Images",
      "sign": "Signer",
      "whiteout": "Masquer",
      "annotate": "Annoter",
      "shapes": "Formes",
      "undo": "Annuler",
      "redo": "Rétablir",
      "editText": "Modifier ou ajouter du texte",
      "findReplace": "Rechercher et remplacer",
      "check": "Coche",
      "cross": "Croix",
      "dot": "Point",
      "textField": "Champ de texte",
      "highlight": "Surligner",
      "strike": "Barrer",
      "underline": "Souligner",
      "freehand": "Dessin à main levée",
      "rect": "Rectangle",
      "ellipse": "Ellipse",
      "line": "Ligne",
      "arrow": "Flèche",
      "find": "Rechercher",
      "replaceWith": "Remplacer par",
      "matchCase": "Respecter la casse",
      "replaceOne": "Remplacer",
      "replaceAll": "Tout remplacer",
      "noMatches": "Aucun résultat",
      "reading": "Lecture de la page {n} sur {total}",
      "previous": "Résultat précédent",
      "next": "Résultat suivant",
      "zoomIn": "Zoom avant",
      "zoomOut": "Zoom arrière",
      "previousPage": "Page précédente",
      "nextPage": "Page suivante",
      "closePdf": "Fermer le PDF",
      "font": "Police",
      "originalFont": "Police d'origine",
      "size": "Taille",
      "color": "Couleur",
      "bold": "Gras",
      "italic": "Italique",
      "thickness": "Épaisseur du trait",
      "move": "Glisser pour déplacer",
      "duplicate": "Dupliquer",
      "remove": "Supprimer",
      "linkAddress": "Adresse du lien",
      "typeHere": "Écrivez ici",
      "hintText": "Cliquez sur un texte pour le modifier. Cliquez sur un espace vide pour ajouter du texte.",
      "hintDraw": "Faites glisser sur la page. Cliquez sur un élément ajouté pour le modifier.",
      "hintMark": "Cliquez à l'endroit où placer la marque.",
      "hintField": "Cliquez ou faites glisser là où l'on doit écrire.",
      "hintLink": "Cliquez sur une ligne de texte ou faites glisser sur une zone pour y mettre un lien.",
      "apply": "Appliquer les modifications",
      "opening": "Ouverture du PDF...",
      "openFailed": "Impossible d'ouvrir ce PDF.",
      "needsPassword": "Ce PDF demande un mot de passe. Retirez-le avec l'outil « Déverrouiller un PDF », puis réessayez.",
      "pageFailed": "Impossible d'afficher cette page. Fermez d'autres onglets et rouvrez le fichier.",
      "saveFailed": "Impossible d'enregistrer le PDF.",
      "download": "Télécharger à nouveau",
      "saved": "Enregistré sous {name}.",
      "scanNote": "Cette page est un scan : son texte fait partie de l'image. Vous pouvez le masquer et écrire par-dessus. Pour rendre le texte sélectionnable, utilisez l'outil Image en texte.",
      "coveredNote": "Page {pages} : une partie du contenu supprimé n'a pu être que recouverte. Elle est cachée, mais reste dans le fichier.",
      "signedNote": "Ce PDF avait une signature numérique. Toute modification l'invalide.",
      "fieldNote": "Ces champs n'ont pas pu être remplis : {names}.",
      "closeConfirm": "Fermer ce PDF ? Vos modifications ne sont pas enregistrées.",
      "badPicture": "Impossible d'ouvrir cette image. Essayez un fichier JPG, PNG, WebP ou HEIC."
    },
    "sign": {
      "newSignature": "Nouvelle signature",
      "drawTab": "Dessiner",
      "typeTab": "Taper",
      "uploadTab": "Importer",
      "clearBtn": "Effacer",
      "signBtn": "Signer et télécharger le PDF",
      "signing": "Application des signatures...",
      "undoStroke": "Annuler le trait",
      "namePlaceholder": "Votre nom",
      "choosePicture": "Choisir une photo de votre signature",
      "removePaper": "Supprimer le papier derrière l'encre",
      "cancel": "Annuler",
      "useSignature": "Utiliser la signature",
      "emptySignature": "Rien à utiliser pour l'instant. Dessinez un peu plus.",
      "badPicture": "Impossible d'ouvrir cette image. Essayez un fichier JPG, PNG, WebP ou HEIC.",
      "insertSaved": "Insérer l'enregistrée",
      "forgetSaved": "Supprimer la signature enregistrée",
      "date": "Date",
      "check": "Coche",
      "watermark": "Filigrane sur chaque page (facultatif)",
      "watermarkPlaceholder": "ex. BROUILLON ou CONFIDENTIEL",
      "record": "Ajouter une page récapitulative",
      "recordHint": "Une dernière page avec le nom du fichier, la date et l'empreinte SHA-256 du fichier d'origine. Ce n'est pas une signature avec certificat.",
      "hintEmpty": "Ajoutez une signature, une date ou une coche sur cette page.",
      "hintMove": "Faites glisser pour déplacer. Tirez le coin pour redimensionner.",
      "fingerprint": "Empreinte SHA-256 du fichier signé. Elle change si quelqu'un modifie le fichier : gardez-la avec votre copie."
    },
    "convert": {
      "convertBtn": "Convertir en {format}",
      "converting": "Conversion en cours...",
      "downloadBtn": "Télécharger le fichier converti",
      "chooseFormat": "Sélectionnez le format de sortie",
      "toPdfDesc": "Conserve pages, styles, images, tableaux et graphiques",
      "wordDesc": "Texte, titres, tableaux, colonnes et images modifiables",
      "excelDesc": "Tableaux en cellules, avec de vrais nombres et dates. Sans les images",
      "slidesDesc": "Une diapositive par page, avec zones de texte modifiables et images",
      "textDesc": "Le texte de chaque page dans l'ordre de lecture",
      "flatLabel": "PDF aplati",
      "flatDesc": "Les champs remplis font partie de la page (PDF/A non certifié)",
      "opening": "Ouverture du fichier...",
      "readingPage": "Lecture de la page {page} sur {total}...",
      "loadingOcr": "Chargement du moteur OCR et des données de langue... {percent} %",
      "ocrPage": "Page {page} sur {total} : lecture du texte de l'image (OCR)...",
      "writing": "Création du fichier...",
      "done": "Terminé. « {name} » est dans vos téléchargements.",
      "ocrNote": "Pages lues par OCR ({languages}) : {pages}. Vérifiez ce texte.",
      "unreadPicture": "Pages peu lisibles, conservées comme images : {pages}.",
      "unreadText": "Pages peu lisibles : {pages}. Comparez-les avec le PDF.",
      "skippedImages": "Images omises car les navigateurs ne lisent pas leur format (WMF, EMF ou TIFF) : {count}.",
      "hiddenSlides": "Diapositives masquées omises : {count}.",
      "noFields": "Ce PDF n'a aucun champ de formulaire : son apparence n'a pas changé.",
      "oldFormat": "L'ancien format .{old} ne peut pas être ouvert ici. Ouvrez le fichier dans Microsoft Office ou LibreOffice, enregistrez-le en .{new}, puis convertissez ce fichier.",
      "otherFormat": "Les fichiers .{ext} ne peuvent pas être ouverts ici. Enregistrez le fichier en .{new} dans son programme d'origine, puis convertissez ce fichier.",
      "scanLanguage": "Langue des pages scannées",
      "detectLanguage": "Détection automatique",
      "scanHint": "Sert à lire le texte des scans et des images.",
      "cancel": "Annuler"
    },
    "imagesToPdf": {
      "convertBtn": "Convertir les images en PDF",
      "converting": "Création du document PDF...",
      "pageSize": "Format de page",
      "fitImage": "Ajuster à l'image",
      "standardA4": "Standard A4",
      "orientation": "Orientation",
      "auto": "Auto",
      "portrait": "Portrait",
      "landscape": "Paysage",
      "margins": "Marges",
      "none": "Aucune",
      "small": "Petites",
      "large": "Grandes",
      "preview": "Aperçu",
      "pageOf": "Page {n} sur {total}",
      "order": "Faites glisser les images dans l'ordre voulu, ou utilisez les flèches.",
      "opening": "Ouverture {n} sur {total}…",
      "unreadable": "Impossible d'ouvrir {files}. Le fichier est endommagé ou n'est pas une image lisible par votre navigateur.",
      "shrinking": "Réduction de l'image {n} sur {total} pour rester sous {size} Ko…",
      "saved": "{name} enregistré. Pages : {count}. Taille : {size}.",
      "under": "Il fait moins de {size} Ko.",
      "missed": "Ce PDF n'a pas pu passer sous {limit} Ko. La plus petite version fait {size}. Essayez avec moins d'images."
    },
    "pdfToImages": {
      "convertBtn": "Convertir en images",
      "converting": "Rendu des pages...",
      "downloadZip": "Télécharger tout en ZIP",
      "format": "Format de sortie"
    },
    "watermark": {
      "applyBtn": "Appliquer le filigrane et télécharger",
      "applying": "Application sur les pages...",
      "watermarkTextLabel": "Texte du filigrane",
      "pageNumbersLabel": "Numérotation des pages"
    },
    "sanitize": {
      "sanitizeBtn": "Nettoyer et télécharger le PDF",
      "sanitizing": "Suppression des métadonnées...",
      "cleanSuccess": "Toutes les métadonnées cachées ont été supprimées avec succès !"
    }
  },
  "trust": {
    "title": "Conçu pour la sécurité, la vitesse et la portabilité",
    "subtitle": "Une architecture 100% côté client autonome qui élimine les risques de confidentialité tout en assurant des performances professionnelles.",
    "zeroUploads": "Zéro téléversement serveur",
    "zeroUploadsDesc": "Les documents sont analysés, modifiés et générés localement dans la mémoire de votre navigateur.",
    "speed": "Vitesse locale instantanée",
    "speedDesc": "Propulsé par PDF.js et Canvas HTML5. Le traitement démarre instantanément sans file d'attente.",
    "privacy": "Confidentialité bancaire",
    "privacyDesc": "Idéal pour les dossiers médicaux, juridiques et financiers où la conformité est obligatoire.",
    "portability": "Accès multi-plateforme",
    "portabilityDesc": "Fonctionne de manière transparente sur mobile, ordinateur et tablette sans nécessiter d'installation."
  },
  "formats": {
    "title": "Support universel des formats de documents",
    "subtitle": "Prise en charge ultra-rapide des principaux formats de documents professionnels directement dans votre navigateur.",
    "badge": "Moteur Universel"
  },
  "footer": {
    "desc": "Suite PDF privée côté client. Traitez vos documents sensibles dans la mémoire du navigateur sans téléversement.",
    "rights": "Tous droits réservés. Suite PDF 100% privée côté client.",
    "organize": "Organiser PDF",
    "convert": "Convertir PDF",
    "editScan": "Éditer & Scanner"
  }
},
  ES: {
    moreTools: {
      protectPdf: { title: 'Proteger PDF', desc: 'Añade una contraseña a un PDF o bloquea la impresión, la copia y la edición.' },
      redactPdf: { title: 'Censurar PDF', desc: 'Tacha en negro nombres, números y otros textos, que se eliminan de verdad.' },
      ocrPdf: { title: 'OCR PDF', desc: 'Haz que un PDF escaneado permita buscar, seleccionar y copiar su texto.' },
      comparePdf: { title: 'Comparar PDF', desc: 'Mira qué ha cambiado entre dos versiones de un PDF.' },
      pageNumbers: { title: 'Numerar páginas', desc: 'Numera las páginas de un PDF con la posición, el estilo y el número inicial que quieras.' },
      cropPdf: { title: 'Recortar PDF', desc: 'Recorta los márgenes de las páginas de un PDF arrastrando un recuadro.' },
      repairPdf: { title: 'Reparar PDF', desc: 'Reconstruye un PDF dañado que no se abre.' },
      flattenPdf: { title: 'Acoplar PDF', desc: 'Convierte campos de formulario, comentarios y sellos en parte fija de la página.' },
      grayscalePdf: { title: 'PDF en escala de grises', desc: 'Pasa un PDF en color a blanco, negro y gris para ahorrar tinta.' },
      extractImages: { title: 'Extraer imágenes de un PDF', desc: 'Guarda las imágenes de un PDF con su calidad original.' },
      resizeImage: { title: 'Cambiar tamaño de imagen', desc: 'Cambia el tamaño de tus fotos en píxeles, centímetros o porcentaje.' },
      cropImage: { title: 'Recortar imagen', desc: 'Recorta, gira o voltea una foto, o córtala en círculo.' },
      convertImage: { title: 'Convertir imagen', desc: 'Convierte HEIC, WebP, AVIF, PNG y otras imágenes a JPG, PNG o WebP.' },
    },
    site: {
      guides: 'Guías',
      relatedGuides: 'Guías relacionadas',
      readGuide: 'Leer la guía',
      suite: 'Herramientas PDF',
      popularUses: 'Usos populares',
      allTools: 'Todas las herramientas PDF',
      compressImage: 'Comprimir imagen',
      compressImageDesc: "Reduce imágenes JPG, PNG, WebP y HEIC al tamaño exacto que pide un formulario.",
      unlockPdf: 'Desbloquear PDF',
      heicToJpg: 'HEIC a JPG',
      unlockPdfDesc: 'Quita la contraseña de un PDF que conoces o elimina las restricciones de impresión y copia.',
      heicToJpgDesc: 'Convierte fotos HEIC del iPhone a JPG, PNG o PDF en tu navegador.',
      imageToText: 'Imagen a texto (OCR)',
      imageToTextDesc: 'Extrae el texto de imágenes, capturas de pantalla y PDF escaneados con OCR.',
      organizePdf: 'Organizar PDF',
      organizePdfDesc: 'Reordena, elimina o extrae páginas de un PDF arrastrando las miniaturas.',
    },
  "nav": {
    "merge": "Unir PDF",
    "split": "Dividir PDF",
    "scan": "Escanear a PDF",
    "convert": "Convertir PDF",
    "edit": "Editar texto PDF",
    "compress": "Comprimir PDF",
    "rotate": "Rotar PDF",
    "sign": "Firmar PDF",
    "imagesToPdf": "Imágenes a PDF",
    "pdfToImages": "PDF a Imágenes",
    "watermark": "Marca de agua y números",
    "sanitize": "Limpiar metadatos",
    "allTools": "Todas las herramientas",
    "installApp": "Instalar app",
    "searchPlaceholder": "Buscar herramientas...",
    "pricing": "Precios"
  },
  "drop": {
    "title": "Suelta tu archivo aquí",
    "hint": "PDF, Word, Excel, PowerPoint, texto o imágenes. Después elige una herramienta.",
    "button": "Elegir archivos",
    "ready": "Estas herramientas pueden abrirlo:",
    "change": "Cambiar",
    "noTool": "Ninguna herramienta puede abrir estos archivos juntos. Prueba de uno en uno.",
    "popular": "Popular"
  },
  "hero": {
    "titleStart": "Todas las herramientas PDF que necesitas,",
    "titleHighlight": "En un solo lugar",
    "subtitle": "Une, divide, escanea, firma, convierte, edita y organiza tus archivos PDF con herramientas rápidas 100% privadas.",
    "searchPlaceholder": "Buscar herramientas (ej: escanear, firmar, unir, comprimir)..."
  },
  "filters": {
    "all": "Todas las herramientas",
    "popular": "Populares",
    "scan_edit": "Escanear & Editar",
    "organize": "Organizar",
    "convert": "Convertir"
  },
  "tools": {
    "editTitle": "Editar texto PDF",
    "editDesc": "Haz clic en cualquier texto existente de tu PDF para editarlo, reemplazarlo o agregar nuevo texto en tu navegador.",
    "scanTitle": "Escanear a PDF",
    "scanDesc": "Captura con cámara, detección automática de esquinas y mejora de documentos en blanco y negro.",
    "compressTitle": "Comprimir PDF",
    "compressDesc": "Reduce el tamaño de tus archivos PDF manteniendo la máxima nitidez y calidad.",
    "signTitle": "Firmar PDF",
    "signDesc": "Dibuja o escribe firmas electrónicas y colócalas en cualquier lugar de tu documento.",
    "mergeTitle": "Unir PDF",
    "mergeDesc": "Combina varios archivos PDF en un solo documento con ordenación por arrastrar y soltar.",
    "convertTitle": "Convertidor Universal",
    "convertDesc": "Convierte Word, Excel, PowerPoint, texto e imágenes a y desde el formato PDF.",
    "splitTitle": "Dividir PDF",
    "splitDesc": "Extrae rangos de páginas específicos o separa páginas en nuevos archivos independientes.",
    "rotateTitle": "Rotar PDF",
    "rotateDesc": "Gira páginas individuales o todo el documento de forma permanente con vista previa en vivo.",
    "imagesToPdfTitle": "Imágenes a PDF",
    "imagesToPdfDesc": "Convierte colecciones de JPG, PNG y WebP en documentos PDF de alta calidad en formato A4.",
    "pdfToImagesTitle": "PDF a Imágenes",
    "pdfToImagesDesc": "Convierte páginas de PDF en imágenes PNG o JPG de alta resolución con descarga en ZIP.",
    "watermarkTitle": "Marca de agua y numeración",
    "watermarkDesc": "Agrega marcas de agua diagonales y numeración de páginas automática en todo el PDF.",
    "sanitizeTitle": "Limpiar metadatos PDF",
    "sanitizeDesc": "Inspecciona y elimina nombres de autor, programas de edición y fechas ocultas para total privacidad."
  },
  "common": {
    "home": "Inicio",
    "tools": "Herramientas",
    "shareTool": "Compartir herramienta",
    "copied": "¡Enlace copiado!",
    "download": "Descargar",
    "processing": "Procesando...",
    "clear": "Borrar",
    "clearAll": "Borrar todo",
    "remove": "Eliminar",
    "backToHome": "Volver al inicio de iKnowAPDF",
    "originalSize": "Tamaño original",
    "compressedSize": "Tamaño comprimido",
    "reduction": "Ahorrado",
    "about": "Acerca de nosotros",
    "contact": "Soporte técnico",
    "privacy": "Política de privacidad",
    "terms": "Términos del servicio",
    "installModalTitle": "Instalar aplicación iKnowAPDF",
    "installModalDesc": "iKnowAPDF se ejecuta 100% localmente en tu ordenador o móvil con acceso sin conexión:",
    "installDesktop": "Escritorio (Chrome / Edge / Brave):",
    "installDesktopDesc": "Haz clic en el icono de instalación en la barra de direcciones de tu navegador a la derecha.",
    "installMobile": "Móvil (Safari / Chrome iOS y Android):",
    "installMobileDesc": "Toca Compartir y luego \"Agregar a pantalla de inicio\".",
    "gotIt": "¡Entendido!",
    "close": "Cerrar"
  },
  "dropzone": {
    "browseOrDrop": "Haga clic para buscar o arrastre sus archivos aquí",
    "dropHere": "Suelte sus archivos aquí...",
    "supportsSingle": "Admite un solo archivo hasta la capacidad de memoria de su navegador.",
    "supportsMultiple": "Admite múltiples archivos. Puede arrastrarlos juntos o seleccionarlos uno por uno.",
    "pasteHint": "También puede pegar directamente con Ctrl+V.",
    "processedLocally": "Procesado localmente en la memoria del navegador",
    "skipped": "Se omitió {files}. Esta herramienta abre: {types}.",
    "damaged": "{files} está dañado o no es un PDF real, así que no se puede abrir.",
    "locked": "{files} está protegido con contraseña. Quítala primero con Desbloquear PDF y vuelve a añadirlo."
  },
  "howItWorks": {
    "titleTemplate": "Cómo usar {tool} en 3 sencillos pasos",
    "step1Title": "1. Seleccione o arrastre su documento",
    "step1Desc": "Arrastre y suelte su archivo en el área de trabajo o haga clic para buscar en su dispositivo. Su archivo se carga directamente en la memoria local sin subirse a ningún servidor remoto.",
    "step2Title": "2. Personalice y previsualice en vivo",
    "step2Desc": "Configure sus preferencias, revise las páginas en tiempo real y aplique cambios de inmediato mediante nuestro motor local de PDF.js y Canvas HTML5.",
    "step3Title": "3. Descarga instantánea sin marcas de agua",
    "step3Desc": "Exporte su documento final compatible con ISO directo al almacenamiento de su dispositivo, sin marcas de agua, sin registros y sin almacenamiento en la nube."
  },
  "toolTrust": {
    "whyChooseTemplate": "¿Por qué procesar sus documentos con {tool} en iKnowAPDF?",
    "whyChooseDesc": "La mayoría de las herramientas PDF en línea suben sus archivos a servidores externos, exponiendo documentos confidenciales. iKnowAPDF elimina por completo las subidas ejecutando todo el proceso en la memoria aislada de su navegador.",
    "ramTitle": "Ejecución 100% local en memoria RAM",
    "ramDesc": "Cada byte de su archivo permanece en su dispositivo. Al cerrar o recargar la pestaña, el documento se borra de la memoria al instante.",
    "zeroWaitTitle": "Cero esperas de subida y descarga",
    "zeroWaitDesc": "Dado que los archivos no viajan por internet hacia una cola de servidor, incluso documentos grandes se procesan en segundos.",
    "fidelityTitle": "Fidelidad de salida de nivel profesional",
    "fidelityDesc": "Construido sobre motores PDF-Lib y PDF.js compatibles con ISO 32000-1 para conservar tipografías nítidas, geometría y diseño original."
  },
  "faq": {
    "headingTemplate": "Preguntas frecuentes — {tool}",
    "homepageHeading": "Preguntas frecuentes",
    "homepageFaqs": [
      {
        "question": "¿Cómo funcionan las herramientas PDF 100% en el cliente?",
        "answer": "Nuestras herramientas ejecutan las utilidades centrales en JavaScript y Canvas HTML5 dentro de su navegador. Sus archivos se procesan exclusivamente en la memoria de su dispositivo sin enviarse a servidores."
      },
      {
        "question": "¿Mis documentos se suben, rastrean o guardan en algún lugar?",
        "answer": "Se suben cero bytes. No operamos servidores de almacenamiento de documentos y no existe registro en la nube. Al cerrar o actualizar la pestaña, la memoria RAM se borra de inmediato."
      },
      {
        "question": "¿Hay límites de tamaño de archivo o número de páginas?",
        "answer": "A diferencia de convertidores con muros de pago que limitan a 10 MB o 20 páginas, nuestra arquitectura cliente no impone restricciones artificiales mientras su dispositivo disponga de memoria suficiente."
      },
      {
        "question": "¿Puedo usar iKnowAPDF sin conexión a internet?",
        "answer": "Sí. Una vez cargada la web, nuestro Service Worker guarda en caché los recursos principales. Puede desconectar el Wi-Fi y continuar escaneando, comprimiendo, uniendo y firmando sin conexión."
      },
      {
        "question": "¿Añaden alguna marca de agua a los documentos exportados?",
        "answer": "Nunca. Todas las herramientas generan archivos limpios, profesionales y libres de marcas de agua bajo la norma ISO 32000-1."
      }
    ],
    "toolFaqs": {
      "qLocalProcess": "¿Cómo procesa {tool} mis archivos sin subirlos a un servidor?",
      "aLocalProcess": "A diferencia de convertidores en la nube que suben sus archivos privados, iKnowAPDF ejecuta {tool} 100% localmente en su navegador usando PDF.js y Canvas HTML5. Su documento nunca sale de su dispositivo.",
      "qFreeNoWatermark": "¿Es {tool} completamente gratuito y sin marcas de agua?",
      "aFreeNoWatermark": "Sí. Puede usar {tool} todas las veces que lo necesite sin crear cuentas, sin suscripciones y sin marcas de agua en los archivos exportados.",
      "qConfidential": "¿Es seguro procesar contratos confidenciales, declaraciones fiscales o documentos médicos?",
      "aConfidential": "Sí. Debido a que no se transmiten bytes por internet, sus registros bancarios, contratos e identificaciones permanecen estrictamente en la memoria RAM y se borran al cerrar la pestaña.",
      "qLimits": "¿Existen límites de tamaño o cantidad de páginas?",
      "aLimits": "No imponemos colas diarias ni límites de páginas. Mientras el navegador de su dispositivo cuente con memoria disponible, puede procesar documentos de cualquier extensión.",
      "qDevices": "¿Qué dispositivos y navegadores son compatibles?",
      "aDevices": "iKnowAPDF funciona de manera óptima en Windows, macOS, Linux, Chromebook, iPhone/iPad (Safari iOS) y Android (Chrome), sin instalar programas ni extensiones."
    }
  },
  "toolUi": {
    "compress": {
      "recommended": "Recomendado",
      "recommendedDesc": "Imágenes más ligeras y nítidas. Conserva texto, enlaces y formularios",
      "extreme": "Compresión máxima",
      "extremeDesc": "Archivo mínimo. Las imágenes pierden algo de detalle, el texto sigue nítido",
      "targetMissed": "Este PDF no puede bajar de {limit} y seguir siendo legible. La versión más pequeña ocupa {size}. Dividirlo en partes puede ayudar.",
      "flattened": "Para no superar este límite, las páginas se convirtieron en imágenes: el texto ya no se puede seleccionar ni buscar.",
      "lossless": "Sin pérdidas / Alta calidad",
      "losslessDesc": "Conserva la máxima fidelidad en imágenes y vectores",
      "compressBtn": "Comprimir documento PDF",
      "downloadBtn": "Descargar PDF comprimido",
      "analyzing": "Analizando flujos del PDF...",
      "optimizing": "Optimizando páginas del documento..."
    },
    "merge": {
      "queueTitle": "Cola de documentos",
      "queueDesc": "Los archivos se combinan de arriba hacia abajo. Arrástrelos o use las flechas para ordenarlos.",
      "clearAll": "Borrar todo",
      "mergeBtn": "Unir archivos PDF",
      "merging": "Uniendo documentos...",
      "downloadBtn": "Descargar PDF unido",
      "addMorePrompt": "Agregue al menos {n} PDF más para activar la unión.",
      "readyPrompt": "Listo para unir {n} documentos en un solo PDF."
    },
    "split": {
      "rangeTitle": "Rango de páginas o selección",
      "rangeDesc": "Haga clic en las miniaturas o escriba rangos de páginas manualmente.",
      "rangePlaceholder": "ej: 1-3, 5, 8-10",
      "splitBtn": "Dividir y descargar PDF",
      "extracting": "Extrayendo páginas...",
      "page": "Página"
    },
    "rotate": {
      "rotateLeft": "Girar a la izquierda 90°",
      "rotateRight": "Girar a la derecha 90°",
      "rotateAll": "Girar todas las páginas",
      "rotateBtn": "Aplicar rotación",
      "rotating": "Rotando documento...",
      "downloadBtn": "Descargar PDF rotado"
    },
    "scan": {
      "takePhoto": "Tomar foto",
      "takePhotoDesc": "Con la cámara del móvil o una webcam",
      "uploadImage": "Subir imagen",
      "uploadImageDesc": "Elige una o varias fotos: JPG, PNG, WebP o HEIC",
      "exportBtn": "Descargar PDF",
      "exporting": "Generando PDF...",
      "addPage": "Agregar otra página",
      "filterClean": "B/N nítido",
      "filterColor": "Color vivo",
      "filterOriginal": "Original",
      "filterGray": "Escala de grises",
      "cornersHint": "Comprueba las cuatro esquinas. Arrastra un punto si no está en la esquina de la página.",
      "findEdges": "Buscar bordes",
      "wholePhoto": "Foto completa",
      "corner": "Esquina",
      "badCorners": "Las esquinas se cruzan. Vuelve a colocarlas alrededor de la página.",
      "next": "Siguiente",
      "working": "Procesando...",
      "failed": "No se pudo procesar esta foto. Inténtalo de nuevo o usa otra foto.",
      "strength": "Intensidad",
      "lighter": "Más claro",
      "darker": "Más oscuro",
      "turn": "Girar",
      "adjust": "Esquinas",
      "earlier": "Mover antes",
      "later": "Mover después",
      "backToPages": "Volver a tus páginas ({count})",
      "camera": "Cámara",
      "cameraFailed": "No se pudo abrir la cámara. Permite el acceso en tu navegador o sube una foto."
    },
    "edit": {
      "text": "Texto",
      "links": "Enlaces",
      "forms": "Formularios",
      "images": "Imágenes",
      "sign": "Firmar",
      "whiteout": "Tapar",
      "annotate": "Anotar",
      "shapes": "Formas",
      "undo": "Deshacer",
      "redo": "Rehacer",
      "editText": "Editar o añadir texto",
      "findReplace": "Buscar y reemplazar",
      "check": "Marca de verificación",
      "cross": "Cruz",
      "dot": "Punto",
      "textField": "Campo de texto",
      "highlight": "Resaltar",
      "strike": "Tachar",
      "underline": "Subrayar",
      "freehand": "Dibujo a mano alzada",
      "rect": "Rectángulo",
      "ellipse": "Elipse",
      "line": "Línea",
      "arrow": "Flecha",
      "find": "Buscar",
      "replaceWith": "Reemplazar por",
      "matchCase": "Coincidir mayúsculas",
      "replaceOne": "Reemplazar",
      "replaceAll": "Reemplazar todo",
      "noMatches": "Sin resultados",
      "reading": "Leyendo la página {n} de {total}",
      "previous": "Resultado anterior",
      "next": "Resultado siguiente",
      "zoomIn": "Acercar",
      "zoomOut": "Alejar",
      "previousPage": "Página anterior",
      "nextPage": "Página siguiente",
      "closePdf": "Cerrar PDF",
      "font": "Fuente",
      "originalFont": "Fuente original",
      "size": "Tamaño",
      "color": "Color",
      "bold": "Negrita",
      "italic": "Cursiva",
      "thickness": "Grosor de línea",
      "move": "Arrastra para mover",
      "duplicate": "Duplicar",
      "remove": "Eliminar",
      "linkAddress": "Dirección del enlace",
      "typeHere": "Escribe aquí",
      "hintText": "Haz clic en un texto para cambiarlo. Haz clic en un espacio vacío para añadir texto.",
      "hintDraw": "Arrastra sobre la página. Haz clic en algo que añadiste para cambiarlo.",
      "hintMark": "Haz clic donde debe ir la marca.",
      "hintField": "Haz clic o arrastra donde se debe escribir.",
      "hintLink": "Haz clic en una línea de texto o arrastra sobre una zona para enlazarla.",
      "apply": "Aplicar cambios",
      "opening": "Abriendo el PDF...",
      "openFailed": "No se pudo abrir este PDF.",
      "needsPassword": "Este PDF pide una contraseña. Quítala con la herramienta Desbloquear PDF y vuelve a intentarlo.",
      "pageFailed": "No se pudo mostrar esta página. Cierra otras pestañas y vuelve a abrir el archivo.",
      "saveFailed": "No se pudo guardar el PDF.",
      "download": "Descargar de nuevo",
      "saved": "Guardado como {name}.",
      "scanNote": "Esta página es un escaneo, así que su texto forma parte de la imagen. Puedes taparlo y escribir encima. Para poder buscar en el texto, usa la herramienta Imagen a texto.",
      "coveredNote": "En la página {pages}, parte de lo que eliminaste solo se pudo tapar. No se ve, pero sigue en el archivo.",
      "signedNote": "Este PDF tenía una firma digital. Cualquier cambio la invalida.",
      "fieldNote": "No se pudieron rellenar estos campos: {names}.",
      "closeConfirm": "¿Cerrar este PDF? Tus cambios no se han guardado.",
      "badPicture": "No se pudo abrir esta imagen. Prueba con un archivo JPG, PNG, WebP o HEIC."
    },
    "sign": {
      "newSignature": "Nueva firma",
      "drawTab": "Dibujar",
      "typeTab": "Escribir",
      "uploadTab": "Subir",
      "clearBtn": "Borrar",
      "signBtn": "Firmar y descargar PDF",
      "signing": "Aplicando firmas...",
      "undoStroke": "Deshacer",
      "namePlaceholder": "Tu nombre",
      "choosePicture": "Elegir una foto de tu firma",
      "removePaper": "Quitar el papel detrás de la tinta",
      "cancel": "Cancelar",
      "useSignature": "Usar firma",
      "emptySignature": "Todavía no hay nada que usar. Dibuja un poco más.",
      "badPicture": "No se pudo abrir esta imagen. Prueba con un archivo JPG, PNG, WebP o HEIC.",
      "insertSaved": "Insertar guardada",
      "forgetSaved": "Eliminar la firma guardada",
      "date": "Fecha",
      "check": "Marca de verificación",
      "watermark": "Marca de agua en todas las páginas (opcional)",
      "watermarkPlaceholder": "p. ej. BORRADOR o CONFIDENCIAL",
      "record": "Añadir una página de registro",
      "recordHint": "Una última página con el nombre del archivo, la fecha y la huella SHA-256 del archivo original. No es una firma con certificado.",
      "hintEmpty": "Añade una firma, una fecha o una marca a esta página.",
      "hintMove": "Arrastra para mover. Tira de la esquina para cambiar el tamaño.",
      "fingerprint": "Huella SHA-256 del archivo firmado. Cambia si alguien modifica el archivo, así que guárdala con tu copia."
    },
    "convert": {
      "convertBtn": "Convertir a {format}",
      "converting": "Convirtiendo archivo...",
      "downloadBtn": "Descargar archivo convertido",
      "chooseFormat": "Selecciona el formato de salida",
      "toPdfDesc": "Conserva páginas, estilos, imágenes, tablas y gráficos",
      "wordDesc": "Texto, títulos, tablas, columnas e imágenes editables",
      "excelDesc": "Tablas en celdas con números y fechas reales. Sin las imágenes",
      "slidesDesc": "Una diapositiva por página, con cuadros de texto editables e imágenes",
      "textDesc": "El texto de cada página en orden de lectura",
      "flatLabel": "PDF aplanado",
      "flatDesc": "Los campos rellenados pasan a formar parte de la página (no es PDF/A certificado)",
      "opening": "Abriendo el archivo...",
      "readingPage": "Leyendo la página {page} de {total}...",
      "loadingOcr": "Cargando el motor OCR y los datos de idioma... {percent} %",
      "ocrPage": "Página {page} de {total}: leyendo el texto de la imagen (OCR)...",
      "writing": "Creando el archivo...",
      "done": "Listo. \"{name}\" está en tus descargas.",
      "ocrNote": "Páginas leídas con OCR ({languages}): {pages}. Revisa ese texto.",
      "unreadPicture": "Páginas poco legibles que quedan como imagen: {pages}.",
      "unreadText": "Páginas poco legibles: {pages}. Compáralas con el PDF.",
      "skippedImages": "Imágenes omitidas porque los navegadores no abren su formato (WMF, EMF o TIFF): {count}.",
      "hiddenSlides": "Diapositivas ocultas omitidas: {count}.",
      "noFields": "Este PDF no tiene campos de formulario, así que su aspecto no cambia.",
      "oldFormat": "Los archivos en el antiguo formato .{old} no se pueden abrir aquí. Ábrelo en Microsoft Office o LibreOffice, guárdalo como .{new} y convierte ese archivo.",
      "otherFormat": "Los archivos .{ext} no se pueden abrir aquí. Guárdalo como .{new} en el programa con el que lo creaste y convierte ese archivo.",
      "scanLanguage": "Idioma de las páginas escaneadas",
      "detectLanguage": "Detectar automáticamente",
      "scanHint": "Sirve para leer el texto de escaneos e imágenes.",
      "cancel": "Cancelar"
    },
    "imagesToPdf": {
      "convertBtn": "Convertir imágenes a PDF",
      "converting": "Creando PDF...",
      "pageSize": "Tamaño de página",
      "fitImage": "Ajustar a imagen",
      "standardA4": "Estándar A4",
      "orientation": "Orientación",
      "auto": "Auto",
      "portrait": "Vertical",
      "landscape": "Horizontal",
      "margins": "Márgenes",
      "none": "Ninguno",
      "small": "Pequeños",
      "large": "Grandes",
      "preview": "Vista previa",
      "pageOf": "Página {n} de {total}",
      "order": "Arrastra las imágenes para ordenarlas o usa las flechas.",
      "opening": "Abriendo {n} de {total}…",
      "unreadable": "No se pudo abrir {files}. El archivo está dañado o no es una imagen que tu navegador pueda leer.",
      "shrinking": "Reduciendo la imagen {n} de {total} para no pasar de {size} KB…",
      "saved": "{name} guardado. Páginas: {count}. Tamaño: {size}.",
      "under": "Pesa menos de {size} KB.",
      "missed": "Este PDF no pudo bajar de {limit} KB. La versión más pequeña pesa {size}. Prueba con menos imágenes."
    },
    "pdfToImages": {
      "convertBtn": "Convertir a imágenes",
      "converting": "Procesando páginas...",
      "downloadZip": "Descargar todo en ZIP",
      "format": "Formato de salida"
    },
    "watermark": {
      "applyBtn": "Aplicar marca de agua y descargar",
      "applying": "Estampando páginas...",
      "watermarkTextLabel": "Texto de marca de agua",
      "pageNumbersLabel": "Números de página"
    },
    "sanitize": {
      "sanitizeBtn": "Limpiar y descargar PDF",
      "sanitizing": "Eliminando metadatos...",
      "cleanSuccess": "¡Todos los metadatos ocultos han sido eliminados con éxito!"
    }
  },
  "trust": {
    "title": "Diseñado para seguridad, velocidad y portabilidad",
    "subtitle": "Una arquitectura autónoma 100% del lado del cliente que elimina riesgos de privacidad con rendimiento empresarial.",
    "zeroUploads": "Cero subidas al servidor",
    "zeroUploadsDesc": "Los documentos se procesan, editan y generan localmente en la memoria de su navegador.",
    "speed": "Velocidad local instantánea",
    "speedDesc": "Impulsado por PDF.js y Canvas HTML5. El procesamiento comienza de inmediato sin colas de espera.",
    "privacy": "Privacidad de nivel bancario",
    "privacyDesc": "Ideal para documentos médicos, legales y financieros donde la confidencialidad es indispensable.",
    "portability": "Acceso multiplataforma",
    "portabilityDesc": "Funciona en navegadores web modernos en móviles, ordenadores y tablets sin necesidad de instalar apps."
  },
  "formats": {
    "title": "Compatibilidad universal de formatos",
    "subtitle": "Gestión ultrarrápida de los principales estándares documentales directamente en su navegador web.",
    "badge": "Motor Universal"
  },
  "footer": {
    "desc": "Suite PDF privada del lado del cliente. Procese documentos sensibles en la memoria del navegador sin subidas al servidor.",
    "rights": "Todos los derechos reservados. Suite PDF 100% privada del lado del cliente.",
    "organize": "Organizar PDF",
    "convert": "Convertir PDF",
    "editScan": "Editar & Escanear"
  }
},
  RU: {
    moreTools: {
      protectPdf: { title: 'Защитить PDF', desc: 'Поставьте пароль на PDF или запретите печать, копирование и редактирование.' },
      redactPdf: { title: 'Скрыть данные в PDF', desc: 'Закрасьте имена, номера и другой текст: он действительно удаляется из файла.' },
      ocrPdf: { title: 'OCR PDF', desc: 'Сделайте отсканированный PDF доступным для поиска, выделения и копирования текста.' },
      comparePdf: { title: 'Сравнить PDF', desc: 'Посмотрите, что изменилось между двумя версиями PDF.' },
      pageNumbers: { title: 'Нумерация страниц', desc: 'Пронумеруйте страницы PDF: положение, стиль и первый номер выбираете вы.' },
      cropPdf: { title: 'Обрезать PDF', desc: 'Обрежьте поля страниц PDF, перетаскивая рамку.' },
      repairPdf: { title: 'Восстановить PDF', desc: 'Соберите заново повреждённый PDF, который не открывается.' },
      flattenPdf: { title: 'Свести PDF', desc: 'Сделайте поля форм, комментарии и штампы неизменяемой частью страницы.' },
      grayscalePdf: { title: 'PDF в оттенках серого', desc: 'Переведите цветной PDF в чёрно-белый, чтобы сэкономить чернила.' },
      extractImages: { title: 'Извлечь изображения из PDF', desc: 'Сохраните картинки из PDF в исходном качестве.' },
      resizeImage: { title: 'Изменить размер изображения', desc: 'Меняйте размер фото в пикселях, сантиметрах или процентах.' },
      cropImage: { title: 'Обрезать изображение', desc: 'Обрежьте, поверните или отразите фото либо вырежьте его кругом.' },
      convertImage: { title: 'Конвертировать изображение', desc: 'Превратите HEIC, WebP, AVIF, PNG и другие картинки в JPG, PNG или WebP.' },
    },
    site: {
      guides: 'Руководства',
      relatedGuides: 'Полезные руководства',
      readGuide: 'Читать',
      suite: 'Инструменты PDF',
      popularUses: 'Популярные сценарии',
      allTools: 'Все инструменты PDF',
      compressImage: 'Сжать изображение',
      compressImageDesc: "Уменьшает JPG, PNG, WebP и HEIC до точного размера, который требует форма.",
      unlockPdf: 'Снять пароль с PDF',
      heicToJpg: 'HEIC в JPG',
      unlockPdfDesc: 'Снимите известный вам пароль с PDF или ограничения на печать и копирование.',
      heicToJpgDesc: 'Конвертируйте фото HEIC с iPhone в JPG, PNG или PDF прямо в браузере.',
      imageToText: 'Распознать текст (OCR)',
      imageToTextDesc: 'Извлекайте текст из изображений, скриншотов и отсканированных PDF с помощью OCR.',
      organizePdf: 'Упорядочить PDF',
      organizePdfDesc: 'Меняйте порядок, удаляйте или извлекайте страницы PDF, перетаскивая миниатюры.',
    },
  "nav": {
    "merge": "Объединить PDF",
    "split": "Разделить PDF",
    "scan": "Сканировать в PDF",
    "convert": "Конвертировать PDF",
    "edit": "Редактировать PDF",
    "compress": "Сжать PDF",
    "rotate": "Повернуть PDF",
    "sign": "Подписать PDF",
    "imagesToPdf": "Изображения в PDF",
    "pdfToImages": "PDF в изображения",
    "watermark": "Водяные знаки",
    "sanitize": "Очистить метаданные",
    "allTools": "Все инструменты",
    "installApp": "Установить",
    "searchPlaceholder": "Поиск инструментов...",
    "pricing": "Тарифы"
  },
  "drop": {
    "title": "Перетащите файл сюда",
    "hint": "PDF, Word, Excel, PowerPoint, текст или изображения. Затем выберите инструмент.",
    "button": "Выбрать файлы",
    "ready": "Его могут открыть эти инструменты:",
    "change": "Изменить",
    "noTool": "Ни один инструмент не открывает эти файлы вместе. Попробуйте по одному.",
    "popular": "Популярно"
  },
  "hero": {
    "titleStart": "Все необходимые инструменты PDF,",
    "titleHighlight": "В одном месте",
    "subtitle": "Объединяйте, разделяйте, сканируйте, подписывайте, конвертируйте, редактируйте и организуйте PDF локально и быстро.",
    "searchPlaceholder": "Поиск инструментов (сканирование, подпись, сжатие, word)..."
  },
  "filters": {
    "all": "Все инструменты",
    "popular": "Популярные",
    "scan_edit": "Скан и Редактор",
    "organize": "Организация",
    "convert": "Конвертация"
  },
  "tools": {
    "editTitle": "Редактировать текст PDF",
    "editDesc": "Нажмите на любой текст в PDF, чтобы изменить, заменить или добавить новый текст прямо в браузере.",
    "scanTitle": "Сканировать в PDF",
    "scanDesc": "Съемка на камеру, автоопределение углов и улучшение четкости документов.",
    "compressTitle": "Сжать PDF",
    "compressDesc": "Уменьшите размер файлов PDF с сохранением высокой четкости и качества документа.",
    "signTitle": "Подписать PDF",
    "signDesc": "Рисуйте или вводите электронные подписи, инициалы и штампы в любом месте документа.",
    "mergeTitle": "Объединить PDF",
    "mergeDesc": "Объедините несколько файлов PDF в один документ с простым изменением порядка страниц.",
    "convertTitle": "Универсальный конвертер",
    "convertDesc": "Конвертируйте Word, Excel, PowerPoint, текст и изображения в PDF и обратно локально.",
    "splitTitle": "Разделить PDF",
    "splitDesc": "Извлеките нужные диапазоны страниц или разделите страницы на отдельные файлы.",
    "rotateTitle": "Повернуть PDF",
    "rotateDesc": "Поворачивайте отдельные страницы или весь документ с наглядным предпросмотром.",
    "imagesToPdfTitle": "Изображения в PDF",
    "imagesToPdfDesc": "Преобразуйте фото JPG, PNG и WebP в аккуратный PDF с форматом A4 или по размеру фото.",
    "pdfToImagesTitle": "PDF в изображения",
    "pdfToImagesDesc": "Извлекайте страницы PDF в изображения PNG или JPG высокого разрешения с загрузкой в ZIP.",
    "watermarkTitle": "Водяные знаки и нумерация",
    "watermarkDesc": "Добавляйте текстовые водяные знаки и автоматическую нумерацию страниц по всему документу.",
    "sanitizeTitle": "Очистить метаданные PDF",
    "sanitizeDesc": "Удалите имя автора, программы создания и скрытые метаданные для полной конфиденциальности."
  },
  "common": {
    "home": "Главная",
    "tools": "Инструменты",
    "shareTool": "Поделиться",
    "copied": "Ссылка скопирована!",
    "download": "Скачать",
    "processing": "Обработка...",
    "clear": "Очистить",
    "clearAll": "Очистить все",
    "remove": "Удалить",
    "backToHome": "Назад на главную iKnowAPDF",
    "originalSize": "Исходный размер",
    "compressedSize": "Сжатый размер",
    "reduction": "Сэкономлено",
    "about": "О нас",
    "contact": "Контакты и поддержка",
    "privacy": "Политика конфиденциальности",
    "terms": "Условия использования",
    "installModalTitle": "Установить приложение iKnowAPDF",
    "installModalDesc": "iKnowAPDF работает на 100% локально на вашем ПК или телефоне офлайн:",
    "installDesktop": "Компьютер (Chrome / Edge / Brave):",
    "installDesktopDesc": "Нажмите на значок установки прямо в адресной строке браузера справа.",
    "installMobile": "Мобильные устройства (Safari / Chrome iOS и Android):",
    "installMobileDesc": "Нажмите кнопку «Поделиться», затем выберите «На экран «Домой»».",
    "gotIt": "Понятно!",
    "close": "Закрыть"
  },
  "dropzone": {
    "browseOrDrop": "Нажмите для выбора или перетащите файлы сюда",
    "dropHere": "Отпустите файлы сюда...",
    "supportsSingle": "Поддерживает один файл в пределах памяти вашего браузера.",
    "supportsMultiple": "Поддерживает несколько файлов. Можно перетащить сразу несколько или добавлять по одному.",
    "pasteHint": "Также можно вставить напрямую сочетанием Ctrl+V.",
    "processedLocally": "Обработка локально в памяти браузера",
    "skipped": "Пропущено: {files}. Этот инструмент открывает: {types}.",
    "damaged": "{files}: файл повреждён или это не настоящий PDF, поэтому его нельзя открыть.",
    "locked": "{files}: файл защищён паролем. Сначала снимите пароль инструментом «Разблокировать PDF», затем добавьте файл снова."
  },
  "howItWorks": {
    "titleTemplate": "Как использовать {tool} за 3 простых шага",
    "step1Title": "1. Выберите или перетащите документ",
    "step1Desc": "Перетащите файл в рабочую область выше или выберите на устройстве. Файл загружается прямо в оперативную память браузера без отправки на удаленные серверы.",
    "step2Title": "2. Настройте и проверьте результат",
    "step2Desc": "Выберите параметры, просматривайте страницы в реальном времени и применяйте изменения мгновенно с помощью локального движка PDF.js и HTML5 Canvas.",
    "step3Title": "3. Мгновенное скачивание без водяных знаков",
    "step3Desc": "Сохраните готовый документ стандарта ISO на свой компьютер или смартфон без водяных знаков, без регистрации и без сохранения в облаке."
  },
  "toolTrust": {
    "whyChooseTemplate": "Почему стоит обрабатывать документы в {tool} на iKnowAPDF?",
    "whyChooseDesc": "Большинство онлайн-сервисов загружают конфиденциальные файлы на сторонние серверы. iKnowAPDF полностью исключает передачу данных, выполняя всю обработку в изолированной оперативной памяти браузера.",
    "ramTitle": "100% локальная обработка в RAM",
    "ramDesc": "Все байты вашего файла остаются на вашем устройстве. Закрытие вкладки моментально удаляет данные из памяти.",
    "zeroWaitTitle": "Никакого ожидания загрузки",
    "zeroWaitDesc": "Поскольку файлы не передаются через интернет в очередь сервера, даже большие документы обрабатываются за считанные секунды.",
    "fidelityTitle": "Студийное качество выходного файла",
    "fidelityDesc": "Построено на движках PDF-Lib и PDF.js стандарта ISO 32000-1 для идеального сохранения векторных шрифтов и структуры макета."
  },
  "faq": {
    "headingTemplate": "Часто задаваемые вопросы — {tool}",
    "homepageHeading": "Часто задаваемые вопросы",
    "homepageFaqs": [
      {
        "question": "Как инструменты PDF работают на 100% на стороне клиента?",
        "answer": "Наши инструменты компилируют код прямо в JavaScript и HTML5 Canvas внутри вашей вкладки. Ваши файлы обрабатываются исключительно в оперативной памяти компьютера и никогда не передаются на сторонние серверы."
      },
      {
        "question": "Загружаются ли мои файлы на сервер или сохраняются ли где-то?",
        "answer": "Ноль байтов передается по сети. Мы не используем серверы хранения документов и не ведем логов в облаке. При закрытии или обновлении вкладки буфер файла мгновенно стирается из RAM."
      },
      {
        "question": "Есть ли ограничения по размеру файла или числу страниц?",
        "answer": "В отличие от платных онлайн-конвертеров с лимитами 10 МБ или 20 страниц, наша локальная архитектура не имеет искусственных ограничений — вы можете обрабатывать файлы любого размера, пока хватает памяти устройства."
      },
      {
        "question": "Можно ли использовать iKnowAPDF без подключения к интернету?",
        "answer": "Да. После первоначальной загрузки Service Worker кэширует ключевые скрипты. Вы можете отключить Wi-Fi и продолжать сканировать, сжимать, объединять и подписывать документы офлайн."
      },
      {
        "question": "Добавляются ли водяные знаки на экспортируемые файлы?",
        "answer": "Никогда. Все инструменты создают чистые профессиональные документы стандарта ISO 32000-1 без каких-либо водяных знаков."
      }
    ],
    "toolFaqs": {
      "qLocalProcess": "Как инструмент {tool} обрабатывает файлы без загрузки на сервер?",
      "aLocalProcess": "В отличие от традиционных облачных конвертеров, iKnowAPDF запускает {tool} полностью в браузере с помощью PDF.js и HTML5 Canvas. Ваш документ никогда не покидает ваше устройство.",
      "qFreeNoWatermark": "Является ли {tool} бесплатным и без водяных знаков?",
      "aFreeNoWatermark": "Да. Вы можете использовать {tool} неограниченное количество раз без создания учетной записи, подписок и без водяных знаков на готовых документах.",
      "qConfidential": "Безопасно ли обрабатывать конфиденциальные договоры, налоговые или медицинские документы?",
      "aConfidential": "Да. Так как данные не передаются через интернет, банковские выписки, юридические соглашения и паспорта остаются строго в локальной RAM и стираются при закрытии вкладки.",
      "qLimits": "Есть ли ограничения по размеру файла или количеству страниц?",
      "aLimits": "Мы не устанавливаем платных барьеров или лимитов страниц. Пока на вашем устройстве достаточно оперативной памяти, вы можете обрабатывать файлы любого объема.",
      "qDevices": "Какие устройства и браузеры поддерживаются?",
      "aDevices": "iKnowAPDF безупречно работает в Windows, macOS, Linux, Chromebook, на iPhone/iPad (Safari iOS) и Android (Chrome) без установки дополнительных программ или плагинов."
    }
  },
  "toolUi": {
    "compress": {
      "recommended": "Рекомендуемый",
      "recommendedDesc": "Картинки легче, но чёткие. Текст, ссылки и формы сохраняются",
      "extreme": "Максимальное сжатие",
      "extremeDesc": "Минимальный размер. Картинки теряют часть деталей, текст остаётся чётким",
      "targetMissed": "Этот PDF не уменьшить до {limit} так, чтобы его можно было прочитать. Самый маленький вариант: {size}. Попробуйте разделить файл на части.",
      "flattened": "Чтобы уложиться в лимит, страницы превращены в картинки: текст больше нельзя выделить или найти поиском.",
      "lossless": "Без потерь / Высокое качество",
      "losslessDesc": "Максимальное сохранение графики и векторных шрифтов",
      "compressBtn": "Сжать документ PDF",
      "downloadBtn": "Скачать сжатый PDF",
      "analyzing": "Анализ структуры PDF...",
      "optimizing": "Оптимизация страниц документа..."
    },
    "merge": {
      "queueTitle": "Очередь документов",
      "queueDesc": "Файлы объединяются сверху вниз. Перетащите их или используйте стрелки, чтобы изменить порядок.",
      "clearAll": "Очистить все",
      "mergeBtn": "Объединить файлы PDF",
      "merging": "Объединение документов...",
      "downloadBtn": "Скачать объединенный PDF",
      "addMorePrompt": "Добавьте еще как минимум {n} PDF для объединения.",
      "readyPrompt": "Готово к объединению {n} PDF в один файл."
    },
    "split": {
      "rangeTitle": "Диапазон страниц или выбор",
      "rangeDesc": "Нажимайте на миниатюры для выбора страниц или введите диапазон вручную.",
      "rangePlaceholder": "напр., 1-3, 5, 8-10",
      "splitBtn": "Разделить и скачать PDF",
      "extracting": "Извлечение страниц...",
      "page": "Страница"
    },
    "rotate": {
      "rotateLeft": "Повернуть влево 90°",
      "rotateRight": "Повернуть вправо 90°",
      "rotateAll": "Повернуть все страницы",
      "rotateBtn": "Применить поворот",
      "rotating": "Поворот документа...",
      "downloadBtn": "Скачать повернутый PDF"
    },
    "scan": {
      "takePhoto": "Сделать фото",
      "takePhotoDesc": "Камерой телефона или веб-камерой",
      "uploadImage": "Загрузить фото",
      "uploadImageDesc": "Выберите одно или несколько фото: JPG, PNG, WebP или HEIC",
      "exportBtn": "Скачать PDF",
      "exporting": "Создание PDF...",
      "addPage": "Добавить еще страницу",
      "filterClean": "Четкий Ч/Б",
      "filterColor": "Яркий цвет",
      "filterOriginal": "Оригинал",
      "filterGray": "Оттенки серого",
      "cornersHint": "Проверьте четыре угла. Перетащите метку, если она не на углу страницы.",
      "findEdges": "Найти края",
      "wholePhoto": "Всё фото",
      "corner": "Угол",
      "badCorners": "Углы пересекаются. Верните их вокруг страницы.",
      "next": "Далее",
      "working": "Обработка...",
      "failed": "Не удалось обработать это фото. Попробуйте ещё раз или выберите другое.",
      "strength": "Насыщенность",
      "lighter": "Светлее",
      "darker": "Темнее",
      "turn": "Повернуть",
      "adjust": "Углы",
      "earlier": "Переместить раньше",
      "later": "Переместить позже",
      "backToPages": "К вашим страницам ({count})",
      "camera": "Камера",
      "cameraFailed": "Не удалось открыть камеру. Разрешите доступ в браузере или загрузите фото."
    },
    "edit": {
      "text": "Текст",
      "links": "Ссылки",
      "forms": "Формы",
      "images": "Изображения",
      "sign": "Подпись",
      "whiteout": "Замазать",
      "annotate": "Пометки",
      "shapes": "Фигуры",
      "undo": "Отменить",
      "redo": "Повторить",
      "editText": "Изменить или добавить текст",
      "findReplace": "Найти и заменить",
      "check": "Галочка",
      "cross": "Крестик",
      "dot": "Точка",
      "textField": "Текстовое поле",
      "highlight": "Выделить цветом",
      "strike": "Зачеркнуть",
      "underline": "Подчеркнуть",
      "freehand": "Рисовать от руки",
      "rect": "Прямоугольник",
      "ellipse": "Эллипс",
      "line": "Линия",
      "arrow": "Стрелка",
      "find": "Найти",
      "replaceWith": "Заменить на",
      "matchCase": "Учитывать регистр",
      "replaceOne": "Заменить",
      "replaceAll": "Заменить все",
      "noMatches": "Ничего не найдено",
      "reading": "Чтение страницы {n} из {total}",
      "previous": "Предыдущее совпадение",
      "next": "Следующее совпадение",
      "zoomIn": "Увеличить",
      "zoomOut": "Уменьшить",
      "previousPage": "Предыдущая страница",
      "nextPage": "Следующая страница",
      "closePdf": "Закрыть PDF",
      "font": "Шрифт",
      "originalFont": "Исходный шрифт",
      "size": "Размер",
      "color": "Цвет",
      "bold": "Полужирный",
      "italic": "Курсив",
      "thickness": "Толщина линии",
      "move": "Потяните, чтобы переместить",
      "duplicate": "Дублировать",
      "remove": "Удалить",
      "linkAddress": "Адрес ссылки",
      "typeHere": "Введите текст",
      "hintText": "Нажмите на текст, чтобы изменить его. Нажмите на пустое место, чтобы добавить новый.",
      "hintDraw": "Проведите по странице. Нажмите на добавленный элемент, чтобы изменить его.",
      "hintMark": "Нажмите туда, где должна быть отметка.",
      "hintField": "Нажмите или проведите там, где нужно вводить текст.",
      "hintLink": "Нажмите на строку текста или выделите область, чтобы добавить ссылку.",
      "apply": "Применить изменения",
      "opening": "Открываем PDF...",
      "openFailed": "Не удалось открыть этот PDF.",
      "needsPassword": "Этот PDF защищён паролем. Снимите пароль инструментом «Снять пароль с PDF» и попробуйте снова.",
      "pageFailed": "Не удалось показать страницу. Закройте другие вкладки и откройте файл снова.",
      "saveFailed": "Не удалось сохранить PDF.",
      "download": "Скачать ещё раз",
      "saved": "Сохранено как {name}.",
      "scanNote": "Эта страница - скан, её текст является частью изображения. Его можно замазать и написать поверх. Чтобы текст можно было искать, используйте инструмент распознавания текста.",
      "coveredNote": "На странице {pages} часть удалённого удалось только закрыть. Она не видна, но осталась в файле.",
      "signedNote": "В этом PDF была цифровая подпись. Любое изменение делает её недействительной.",
      "fieldNote": "Не удалось заполнить поля: {names}.",
      "closeConfirm": "Закрыть этот PDF? Изменения не сохранены.",
      "badPicture": "Не удалось открыть изображение. Попробуйте файл JPG, PNG, WebP или HEIC."
    },
    "sign": {
      "newSignature": "Новая подпись",
      "drawTab": "Нарисовать",
      "typeTab": "Ввести текст",
      "uploadTab": "Загрузить",
      "clearBtn": "Очистить",
      "signBtn": "Подписать и скачать PDF",
      "signing": "Добавление подписей...",
      "undoStroke": "Отменить штрих",
      "namePlaceholder": "Ваше имя",
      "choosePicture": "Выбрать фото подписи",
      "removePaper": "Убрать бумагу за чернилами",
      "cancel": "Отмена",
      "useSignature": "Использовать подпись",
      "emptySignature": "Пока использовать нечего. Нарисуйте ещё немного.",
      "badPicture": "Не удалось открыть изображение. Попробуйте файл JPG, PNG, WebP или HEIC.",
      "insertSaved": "Вставить сохранённую",
      "forgetSaved": "Удалить сохранённую подпись",
      "date": "Дата",
      "check": "Галочка",
      "watermark": "Водяной знак на каждой странице (необязательно)",
      "watermarkPlaceholder": "напр. ЧЕРНОВИК или КОНФИДЕНЦИАЛЬНО",
      "record": "Добавить страницу с данными о подписании",
      "recordHint": "Последняя страница с именем файла, датой и отпечатком SHA-256 исходного файла. Это не подпись с сертификатом.",
      "hintEmpty": "Добавьте на страницу подпись, дату или галочку.",
      "hintMove": "Перетащите, чтобы переместить. Потяните за угол, чтобы изменить размер.",
      "fingerprint": "Отпечаток SHA-256 подписанного файла. Он изменится, если файл кто-то изменит, поэтому храните его вместе с копией."
    },
    "convert": {
      "convertBtn": "Конвертировать в {format}",
      "converting": "Конвертация файла...",
      "downloadBtn": "Скачать готовый файл",
      "chooseFormat": "Выберите выходной формат",
      "toPdfDesc": "Сохраняет страницы, стили, картинки, таблицы и диаграммы",
      "wordDesc": "Редактируемый текст, заголовки, таблицы, колонки и картинки",
      "excelDesc": "Таблицы в ячейках с настоящими числами и датами. Без картинок",
      "slidesDesc": "Один слайд на страницу: редактируемый текст и картинки",
      "textDesc": "Текст каждой страницы в порядке чтения",
      "flatLabel": "PDF без полей",
      "flatDesc": "Заполненные поля становятся частью страницы (без сертификата PDF/A)",
      "opening": "Открываем файл...",
      "readingPage": "Читаем страницу {page} из {total}...",
      "loadingOcr": "Загружаем движок OCR и языковые данные... {percent}%",
      "ocrPage": "Страница {page} из {total}: распознаём текст на картинке (OCR)...",
      "writing": "Создаём файл...",
      "done": "Готово. Файл «{name}» в загрузках.",
      "ocrNote": "Страницы, прочитанные через OCR ({languages}): {pages}. Проверьте этот текст.",
      "unreadPicture": "Плохо читаемые страницы остались картинками: {pages}.",
      "unreadText": "Плохо читаемые страницы: {pages}. Сверьте их с PDF.",
      "skippedImages": "Пропущены картинки, формат которых браузеры не открывают (WMF, EMF или TIFF): {count}.",
      "hiddenSlides": "Пропущены скрытые слайды: {count}.",
      "noFields": "В этом PDF нет полей формы, поэтому его вид не изменился.",
      "oldFormat": "Файлы старого формата .{old} здесь не открываются. Откройте файл в Microsoft Office или LibreOffice, сохраните как .{new} и конвертируйте его.",
      "otherFormat": "Файлы .{ext} здесь не открываются. Сохраните файл как .{new} в исходной программе и конвертируйте его.",
      "scanLanguage": "Язык отсканированных страниц",
      "detectLanguage": "Определять автоматически",
      "scanHint": "Нужен для чтения текста на сканах и картинках.",
      "cancel": "Отмена"
    },
    "imagesToPdf": {
      "convertBtn": "Преобразовать в PDF",
      "converting": "Создание документа PDF...",
      "pageSize": "Размер страницы",
      "fitImage": "По размеру фото",
      "standardA4": "Стандартный A4",
      "orientation": "Ориентация",
      "auto": "Авто",
      "portrait": "Книжная",
      "landscape": "Альбомная",
      "margins": "Поля",
      "none": "Нет",
      "small": "Узкие",
      "large": "Широкие",
      "preview": "Просмотр",
      "pageOf": "Страница {n} из {total}",
      "order": "Перетащите изображения в нужном порядке или используйте стрелки.",
      "opening": "Открываем {n} из {total}…",
      "unreadable": "Не удалось открыть: {files}. Файл повреждён или браузер не читает такие изображения.",
      "shrinking": "Уменьшаем изображение {n} из {total}, чтобы уложиться в {size} КБ…",
      "saved": "Сохранено: {name}. Страниц: {count}. Размер: {size}.",
      "under": "Это меньше {size} КБ.",
      "missed": "Не удалось сделать PDF меньше {limit} КБ. Самый маленький вариант: {size}. Возьмите меньше изображений."
    },
    "pdfToImages": {
      "convertBtn": "Преобразовать в изображения",
      "converting": "Рендеринг страниц...",
      "downloadZip": "Скачать все в ZIP",
      "format": "Формат изображений"
    },
    "watermark": {
      "applyBtn": "Применить водяной знак и скачать",
      "applying": "Нанесение водяных знаков...",
      "watermarkTextLabel": "Текст водяного знака",
      "pageNumbersLabel": "Номера страниц"
    },
    "sanitize": {
      "sanitizeBtn": "Очистить и скачать PDF",
      "sanitizing": "Удаление скрытых метаданных...",
      "cleanSuccess": "Все скрытые метаданные успешно удалены!"
    }
  },
  "trust": {
    "title": "Создано для безопасности, скорости и мобильности",
    "subtitle": "Автономная архитектура на стороне клиента, устраняющая угрозы конфиденциальности при высоком качестве.",
    "zeroUploads": "Без загрузки на сервер",
    "zeroUploadsDesc": "Документы анализируются, редактируются и создаются локально в оперативной памяти вашего браузера.",
    "speed": "Мгновенная скорость работы",
    "speedDesc": "На базе PDF.js и Canvas HTML5. Обработка начинается моментально без ожидания очереди.",
    "privacy": "Банковский уровень защиты",
    "privacyDesc": "Идеально подходит для медицинской, юридической и финансовой документации.",
    "portability": "Доступ на любых платформах",
    "portabilityDesc": "Работает одинаково быстро на смартфонах, компьютерах и планшетах без установки сторонних программ."
  },
  "formats": {
    "title": "Поддержка всех ключевых форматов",
    "subtitle": "Высокоскоростная обработка корпоративных и персональных документов прямо в вашем браузере.",
    "badge": "Универсальный Движок"
  },
  "footer": {
    "desc": "Конфиденциальные инструменты PDF в браузере. Обработка документов в оперативной памяти без загрузки на серверы.",
    "rights": "Все права защищены. 100% конфиденциальные инструменты PDF в браузере.",
    "organize": "Организация PDF",
    "convert": "Конвертация PDF",
    "editScan": "Редактор и Скан"
  }
},
  AR: {
    moreTools: {
      protectPdf: { title: 'حماية PDF', desc: 'أضف كلمة مرور إلى ملف PDF، أو امنع الطباعة والنسخ والتعديل.' },
      redactPdf: { title: 'حجب بيانات PDF', desc: 'غطِّ الأسماء والأرقام والنصوص بالأسود مع حذفها فعليًا من الملف.' },
      ocrPdf: { title: 'التعرف على النص في PDF', desc: 'اجعل ملف PDF الممسوح ضوئيًا قابلًا للبحث وتحديد النص ونسخه.' },
      comparePdf: { title: 'مقارنة PDF', desc: 'اعرف ما الذي تغيّر بين نسختين من ملف PDF.' },
      pageNumbers: { title: 'ترقيم الصفحات', desc: 'رقّم صفحات PDF مع اختيار الموضع والشكل ورقم البداية.' },
      cropPdf: { title: 'قص صفحات PDF', desc: 'اقتطع هوامش صفحات PDF بسحب إطار.' },
      repairPdf: { title: 'إصلاح PDF', desc: 'أعد بناء ملف PDF تالف لا يفتح.' },
      flattenPdf: { title: 'تسطيح PDF', desc: 'اجعل حقول النماذج والتعليقات والأختام جزءًا ثابتًا من الصفحة.' },
      grayscalePdf: { title: 'PDF بتدرج الرمادي', desc: 'حوّل ملف PDF الملون إلى الأبيض والأسود والرمادي لتوفير الحبر.' },
      extractImages: { title: 'استخراج الصور من PDF', desc: 'احفظ الصور الموجودة داخل PDF بجودتها الأصلية.' },
      resizeImage: { title: 'تغيير حجم الصورة', desc: 'غيّر حجم الصور بالبكسل أو السنتيمتر أو النسبة المئوية.' },
      cropImage: { title: 'قص الصورة', desc: 'قص الصورة أو دوّرها أو اقلبها، أو قصها على شكل دائرة.' },
      convertImage: { title: 'تحويل الصور', desc: 'حوّل صور HEIC وWebP وAVIF وPNG وغيرها إلى JPG أو PNG أو WebP.' },
    },
    site: {
      guides: 'الأدلة',
      relatedGuides: 'أدلة ذات صلة',
      readGuide: 'اقرأ الدليل',
      suite: 'أدوات PDF مجانية',
      popularUses: 'استخدامات شائعة',
      allTools: 'جميع أدوات PDF',
      compressImage: 'ضغط الصور',
      compressImageDesc: "صغّر صور JPG وPNG وWebP وHEIC إلى الحجم المطلوب في النموذج بالضبط.",
      unlockPdf: 'فتح قفل PDF',
      heicToJpg: 'تحويل HEIC إلى JPG',
      unlockPdfDesc: 'أزل كلمة مرور ملف PDF تعرفها، أو ارفع قيود الطباعة والنسخ.',
      heicToJpgDesc: 'حوّل صور HEIC من iPhone إلى JPG أو PNG أو PDF داخل متصفحك.',
      imageToText: 'استخراج النص من الصور (OCR)',
      imageToTextDesc: 'استخرج النص من الصور ولقطات الشاشة وملفات PDF الممسوحة ضوئيًا باستخدام OCR.',
      organizePdf: 'تنظيم PDF',
      organizePdfDesc: 'أعد ترتيب صفحات PDF أو احذفها أو استخرجها بسحب الصور المصغرة.',
    },
  "nav": {
    "merge": "دمج PDF",
    "split": "تقسيم PDF",
    "scan": "مسح إلى PDF",
    "convert": "تحويل PDF",
    "edit": "تعديل نص PDF",
    "compress": "ضغط PDF",
    "rotate": "تدوير PDF",
    "sign": "توقيع PDF",
    "imagesToPdf": "الصور إلى PDF",
    "pdfToImages": "تحويل PDF إلى صور",
    "watermark": "علامة مائية وترقيم",
    "sanitize": "تنظيف البيانات الوصفية",
    "allTools": "جميع الأدوات",
    "installApp": "تثبيت التطبيق",
    "searchPlaceholder": "البحث عن أدوات...",
    "pricing": "الأسعار"
  },
  "drop": {
    "title": "أفلت ملفك هنا",
    "hint": "ملفات PDF أو Word أو Excel أو PowerPoint أو نصوص أو صور. ثم اختر أداة.",
    "button": "اختر الملفات",
    "ready": "يمكن لهذه الأدوات فتحه:",
    "change": "تغيير",
    "noTool": "لا توجد أداة تفتح هذه الملفات معًا. جرّبها واحدًا تلو الآخر.",
    "popular": "شائع"
  },
  "hero": {
    "titleStart": "كل أدوات PDF التي تحتاجها،",
    "titleHighlight": "في مكان واحد",
    "subtitle": "ادمج وقسّم وامسح ووقّع وحوّل وعدّل ونظّم ملفات PDF مع خصوصية كاملة بنسبة 100% داخل متصفحك.",
    "searchPlaceholder": "ابحث عن أي أداة (دمج، توقيع، مسح، تحويل، ضغط)..."
  },
  "filters": {
    "all": "جميع الأدوات",
    "popular": "الشائعة",
    "scan_edit": "المسح والتعديل",
    "organize": "تنظيم",
    "convert": "تحويل"
  },
  "tools": {
    "editTitle": "تعديل نص PDF",
    "editDesc": "انقر على أي نص موجود داخل ملف PDF لتعديله أو استبداله أو مسحه أو إضافة نص جديد مباشرة.",
    "scanTitle": "مسح إلى PDF",
    "scanDesc": "التقاط بالكاميرا مع تحديد تلقائي للحواف وفلاتر تباين للمستندات الورقية والإيصالات.",
    "compressTitle": "ضغط PDF",
    "compressDesc": "تقليل حجم ملفات PDF مع الحفاظ على أقصى درجات الوضوح والجودة العالية.",
    "signTitle": "توقيع PDF",
    "signDesc": "رسم أو كتابة توقيعك الإلكتروني ووضع الأختام والتواريخ في أي مكان على المستند.",
    "mergeTitle": "دمج PDF",
    "mergeDesc": "دمج عدة ملفات PDF في مستند واحد منظم مع إمكانية ترتيب الصفحات بالسحب والإفلات.",
    "convertTitle": "محول PDF الشامل",
    "convertDesc": "تحويل ملفات Word و Excel و PowerPoint والصور والنصوص من وإلى صيغة PDF.",
    "splitTitle": "تقسيم PDF",
    "splitDesc": "استخراج نطاقات صفحات محددة أو فصل الصفحات الفردية إلى مستندات مستقلة.",
    "rotateTitle": "تدوير PDF",
    "rotateDesc": "تدوير صفحات محددة أو كامل المستند بشكل دائم مع معاينة بصرية فورية.",
    "imagesToPdfTitle": "تحويل الصور إلى PDF",
    "imagesToPdfDesc": "تحويل مجموعات صور JPG و PNG و WebP إلى ملفات PDF احترافية بمقاس A4.",
    "pdfToImagesTitle": "تحويل PDF إلى صور",
    "pdfToImagesDesc": "استخراج صفحات مستندات PDF إلى صور PNG أو JPG عالية الدقة في ملف ZIP.",
    "watermarkTitle": "علامة مائية وترقيم الصفحات",
    "watermarkDesc": "إضافة علامات مائية مائلة (سري، مسودة) وترقيم الصفحات تلقائياً لكل صفحة.",
    "sanitizeTitle": "تنظيف بيانات PDF الوصفية",
    "sanitizeDesc": "إزالة بيانات الكاتب والبرامج وتواريخ التعديل المخفية لضمان الخصوصية التامة."
  },
  "common": {
    "home": "الرئيسية",
    "tools": "الأدوات",
    "shareTool": "مشاركة الأداة",
    "copied": "تم نسخ الرابط!",
    "download": "تحميل",
    "processing": "جاري المعالجة...",
    "clear": "مسح",
    "clearAll": "مسح الكل",
    "remove": "إزالة",
    "backToHome": "الرجوع للرئيسية iKnowAPDF",
    "originalSize": "الحجم الأصلي",
    "compressedSize": "الحجم بعد الضغط",
    "reduction": "تم توفير",
    "about": "من نحن",
    "contact": "اتصل بنا والدعم",
    "privacy": "سياسة الخصوصية",
    "terms": "شروط الخدمة",
    "installModalTitle": "تثبيت تطبيق iKnowAPDF",
    "installModalDesc": "يعمل iKnowAPDF محلياً بنسبة 100% على حاسوبك أو هاتفك مع دعم العمل بدون إنترنت. للتثبيت:",
    "installDesktop": "أجهزة الكمبيوتر (Chrome / Edge / Brave):",
    "installDesktopDesc": "انقر على أيقونة التثبيت الموجودة مباشرة داخل شريط عنوان المتصفح على الجانب.",
    "installMobile": "الهواتف الذكية (Safari / Chrome على iOS و Android):",
    "installMobileDesc": "اضغط على زر المشاركة ثم اختر \"إضافة إلى الشاشة الرئيسية\".",
    "gotIt": "حسناً، فهمت!",
    "close": "إغلاق"
  },
  "dropzone": {
    "browseOrDrop": "انقر للاختيار أو اسحب ملفاتك هنا",
    "dropHere": "أفلت ملفاتك هنا...",
    "supportsSingle": "يدعم ملفاً واحداً حتى سعة ذاكرة المتصفح المتوفرة.",
    "supportsMultiple": "يدعم عدة ملفات معاً. يمكنك سحبها دفعة واحدة أو إضافتها واحداً تلو الآخر.",
    "pasteHint": "يمكنك أيضاً اللصق مباشرة باستخدام اختصار Ctrl+V.",
    "processedLocally": "تتم المعالجة محلياً داخل ذاكرة المتصفح",
    "skipped": "تم تخطي {files}. تفتح هذه الأداة: {types}.",
    "damaged": "{files} تالف أو ليس ملف PDF حقيقيًا، لذلك لا يمكن فتحه.",
    "locked": "{files} محمي بكلمة مرور. أزل كلمة المرور أولًا بأداة فتح قفل PDF ثم أضفه من جديد."
  },
  "howItWorks": {
    "titleTemplate": "كيفية استخدام {tool} في 3 خطوات بسيطة",
    "step1Title": "1. اختر أو اسحب مستندك",
    "step1Desc": "اسحب ملفك وأفلته في مساحة العمل أعلاه أو انقر لاختياره من جهازك. يتم تحميل الملف مباشرة في ذاكرة المتصفح المحلية دون رفعه إلى أي خادم خارجي.",
    "step2Title": "2. اضبط الخيارات وعاين مباشرة",
    "step2Desc": "اضبط الخيارات والإعدادات المفضلة، عاين الصفحات في الوقت الفعلي، وطبّق التعديلات فورياً بفضل محرك PDF.js و HTML5 Canvas المدمج في المتصفح.",
    "step3Title": "3. تحميل فوري ونظيف بدون علامة مائية",
    "step3Desc": "قم بتصدير مستندك القياسي المتوافق مع معايير ISO مباشرة إلى ذاكرة هاتفك أو حاسوبك بدون أي علامات مائية وبدون تسجيل وبدون حفظ في السحابة."
  },
  "toolTrust": {
    "whyChooseTemplate": "لماذا تختار {tool} عبر منصة iKnowAPDF؟",
    "whyChooseDesc": "معظم أدوات PDF عبر الإنترنت تقوم برفع ملفاتك الخاصة إلى خوادم سحابية بعيدة مما يعرض بياناتك الحساسة للمخاطر. منصة iKnowAPDF تلغي الرفع السحابي تماماً وتقوم بتنفيذ معالجة المستندات بنسبة 100% داخل ذاكرة متصفحك المحمية.",
    "ramTitle": "معالجة محلية 100% في الذاكرة العشوائية (RAM)",
    "ramDesc": "كل بايت من ملفك يبقى حصرياً داخل جهازك. بمجرد إغلاق لسان التبويب أو تحديثه يتم مسح المستند نهائياً من الذاكرة.",
    "zeroWaitTitle": "سرعة فورية بدون انتظار رفع أو تنزيل",
    "zeroWaitDesc": "نظراً لعدم نقل الملفات عبر الإنترنت إلى طوابير انتظار الخوادم، تتم معالجة المستندات الكبيرة متعددة الصفحات في ثوانٍ معدودة.",
    "fidelityTitle": "دقة وجودة إخراج احترافية فائقة",
    "fidelityDesc": "مبني على محركات PDF-Lib و PDF.js المتوافقة مع معايير ISO 32000-1 للحفاظ على حدة الخطوط وسلامة التصميم وتنسيق الصفحات."
  },
  "faq": {
    "headingTemplate": "الأسئلة الشائعة — {tool}",
    "homepageHeading": "الأسئلة الشائعة",
    "homepageFaqs": [
      {
        "question": "كيف تعمل أدوات PDF الخاصة بكم محلياً 100% في المتصفح؟",
        "answer": "تقوم أدواتنا بتشغيل المحركات البرمجية مباشرة عبر تقنيات PDF.js و JavaScript و HTML5 Canvas داخل لسان تبويب متصفحك. تتم معالجة ملفاتك بالكامل في الذاكرة المحلية لجهازك دون إرسالها نهائياً عبر الإنترنت إلى أي خادم بعيد."
      },
      {
        "question": "هل يتم رفع مستنداتي أو تتبعها أو تخزينها في أي مكان؟",
        "answer": "لا يتم رفع أي بايت على الإطلاق. نحن لا نشغل خوادم لتخزين المستندات ولا يوجد أي تسجيل في السحابة. بمجرد إغلاق لسان تبويب المتصفح أو تحديثه، يتم مسح المستند نهائياً من الذاكرة العشوائية RAM."
      },
      {
        "question": "هل يوجد حد أقصى لحجم الملف أو عدد الصفحات؟",
        "answer": "على عكس المحولات التقليدية عبر الإنترنت التي تفرض قيوداً صارمة مثل 10 ميجابايت أو 20 صفحة، فإن بنيتنا المحلية لا تفرض أي قيود أو اشتراكات. طالما يمتلك جهازك ذاكرة كافية، يمكنك معالجة ملفات بأي حجم."
      },
      {
        "question": "هل يمكنني استخدام iKnowAPDF بدون اتصال بالإنترنت؟",
        "answer": "نعم. بمجرد اكتمال تحميل هذا التطبيق في متصفحك، يقوم Service Worker بتخزين الملفات البرمجية الأساسية. يمكنك فصل شبكة Wi-Fi ومتابعة المسح والضغط والدمج والتوقيع بدون إنترنت."
      },
      {
        "question": "هل تضعون أي علامات مائية على ملفاتي المصدرة؟",
        "answer": "أبداً. جميع الأدوات تنتج مستندات نظيفة واحترافية وبدون أي علامة مائية بصيغة PDF القياسية المتوافقة مع ISO 32000-1."
      }
    ],
    "toolFaqs": {
      "qLocalProcess": "كيف تعالج أداة {tool} ملفاتي بدون رفعها إلى خادم؟",
      "aLocalProcess": "على عكس المحولات السحابية التقليدية التي ترفع ملفاتك إلى خوادم بعيدة، تنفذ iKnowAPDF أداة {tool} محلياً 100% داخل متصفحك باستخدام PDF.js و HTML5 Canvas. لا يغادر مستندك هاتفك أو حاسوبك إطلاقاً.",
      "qFreeNoWatermark": "هل أداة {tool} مجانية تماماً وبدون أي علامات مائية؟",
      "aFreeNoWatermark": "نعم. يمكنك استخدام {tool} بعدد غير محدود من المرات بدون إنشاء حساب، وبدون اشتراك، وبدون أي علامات مائية على المستندات المصدرة.",
      "qConfidential": "هل من الآمن معالجة العقود السرية والبيانات الضريبية والسجلات الطبية؟",
      "aConfidential": "نعم بكل تأكيد. نظراً لعدم نقل أي بايت عبر الإنترنت، تظل كشوفات الحسابات والعقود القانونية والهويات محفوظة بشكل صارم في ذاكرة جهازك فقط ويتم مسحها فور إغلاق الصفحة.",
      "qLimits": "هل هناك قيود على حجم الملفات أو عدد الصفحات؟",
      "aLimits": "نحن لا نفرض طوابير انتظار يومية ولا قيوداً على عدد الصفحات. طالما تتوفر ذاكرة كافية في جهازك، يمكنك معالجة مستندات متعددة الصفحات بأي حجم.",
      "qDevices": "ما هي الأجهزة والمتصفحات المدعومة؟",
      "aDevices": "تعمل iKnowAPDF بسلاسة تامة عبر Windows و macOS و Linux و Chromebook و iPhone/iPad (متصفح Safari) و Android (متصفح Chrome) بدون تثبيت أي برامج أو إضافات."
    }
  },
  "toolUi": {
    "compress": {
      "recommended": "موصى به",
      "recommendedDesc": "صور أخف وواضحة، مع الحفاظ على النص والروابط والنماذج",
      "extreme": "أقصى ضغط",
      "extremeDesc": "أصغر ملف. تفقد الصور بعض التفاصيل ويبقى النص واضحا",
      "targetMissed": "لا يمكن تصغير هذا الملف إلى أقل من {limit} مع بقائه مقروءًا. أصغر نسخة حجمها {size}. قد يساعد تقسيمه إلى أجزاء.",
      "flattened": "للوصول إلى هذا الحجم تم تحويل الصفحات إلى صور، لذلك لم يعد بالإمكان تحديد النص أو البحث فيه.",
      "lossless": "بدون فقدان الجودة",
      "losslessDesc": "الحفاظ على أعلى جودة للمتجهات والرسومات والخطوط",
      "compressBtn": "ضغط مستند PDF",
      "downloadBtn": "تحميل ملف PDF المضغوط",
      "analyzing": "جاري تحليل بنية ملف PDF...",
      "optimizing": "جاري تحسين صفحات المستند..."
    },
    "merge": {
      "queueTitle": "قائمة المستندات",
      "queueDesc": "يتم دمج الملفات من الأعلى إلى الأسفل. اسحبها أو استخدم الأسهم لإعادة الترتيب.",
      "clearAll": "مسح الكل",
      "mergeBtn": "دمج ملفات PDF",
      "merging": "جاري دمج المستندات...",
      "downloadBtn": "تحميل ملف PDF المدمج",
      "addMorePrompt": "أضف {n} ملف PDF آخر على الأقل لتفعيل خيار الدمج.",
      "readyPrompt": "جاهز لدمج {n} مستندات في ملف واحد."
    },
    "split": {
      "rangeTitle": "نطاق الصفحات أو التحديد",
      "rangeDesc": "انقر على صور الصفحات لاختيارها أو اكتب أرقام النطاقات يدوياً.",
      "rangePlaceholder": "مثال: 1-3, 5, 8-10",
      "splitBtn": "تقسيم وتحميل PDF",
      "extracting": "جاري استخراج الصفحات...",
      "page": "صفحة"
    },
    "rotate": {
      "rotateLeft": "تدوير لليسار 90°",
      "rotateRight": "تدوير لليمين 90°",
      "rotateAll": "تدوير جميع الصفحات",
      "rotateBtn": "تطبيق التدوير",
      "rotating": "جاري تدوير المستند...",
      "downloadBtn": "تحميل ملف PDF المعدل"
    },
    "scan": {
      "takePhoto": "التقاط صورة",
      "takePhotoDesc": "استخدم كاميرا الهاتف أو كاميرا الويب",
      "uploadImage": "رفع صورة",
      "uploadImageDesc": "اختر صورة أو أكثر: JPG أو PNG أو WebP أو HEIC",
      "exportBtn": "تنزيل PDF",
      "exporting": "جاري إنشاء ملف PDF...",
      "addPage": "إضافة صفحة أخرى",
      "filterClean": "أبيض وأسود نقي",
      "filterColor": "ألوان واضحة",
      "filterOriginal": "الصورة الأصلية",
      "filterGray": "تدرج رمادي",
      "cornersHint": "تحقق من الزوايا الأربع. اسحب العلامة إذا لم تكن على زاوية الصفحة.",
      "findEdges": "البحث عن الحواف",
      "wholePhoto": "الصورة كاملة",
      "corner": "زاوية",
      "badCorners": "الزوايا متقاطعة. أعدها حول الصفحة.",
      "next": "التالي",
      "working": "جارٍ المعالجة...",
      "failed": "تعذرت معالجة هذه الصورة. حاول مرة أخرى أو استخدم صورة أخرى.",
      "strength": "الشدة",
      "lighter": "أفتح",
      "darker": "أغمق",
      "turn": "تدوير",
      "adjust": "الزوايا",
      "earlier": "نقل للأمام",
      "later": "نقل للخلف",
      "backToPages": "العودة إلى صفحاتك ({count})",
      "camera": "الكاميرا",
      "cameraFailed": "تعذر فتح الكاميرا. اسمح بالوصول إليها في المتصفح أو ارفع صورة."
    },
    "edit": {
      "text": "نص",
      "links": "روابط",
      "forms": "نماذج",
      "images": "صور",
      "sign": "توقيع",
      "whiteout": "إخفاء",
      "annotate": "تعليقات",
      "shapes": "أشكال",
      "undo": "تراجع",
      "redo": "إعادة",
      "editText": "تعديل نص أو إضافته",
      "findReplace": "بحث واستبدال",
      "check": "علامة صح",
      "cross": "علامة خطأ",
      "dot": "نقطة",
      "textField": "حقل نص",
      "highlight": "تظليل",
      "strike": "يتوسطه خط",
      "underline": "تسطير",
      "freehand": "رسم حر",
      "rect": "مستطيل",
      "ellipse": "شكل بيضاوي",
      "line": "خط",
      "arrow": "سهم",
      "find": "بحث",
      "replaceWith": "استبدال بـ",
      "matchCase": "مطابقة حالة الأحرف",
      "replaceOne": "استبدال",
      "replaceAll": "استبدال الكل",
      "noMatches": "لا توجد نتائج",
      "reading": "قراءة الصفحة {n} من {total}",
      "previous": "النتيجة السابقة",
      "next": "النتيجة التالية",
      "zoomIn": "تكبير",
      "zoomOut": "تصغير",
      "previousPage": "الصفحة السابقة",
      "nextPage": "الصفحة التالية",
      "closePdf": "إغلاق الملف",
      "font": "الخط",
      "originalFont": "الخط الأصلي",
      "size": "الحجم",
      "color": "اللون",
      "bold": "غامق",
      "italic": "مائل",
      "thickness": "سماكة الخط",
      "move": "اسحب للتحريك",
      "duplicate": "تكرار",
      "remove": "حذف",
      "linkAddress": "عنوان الرابط",
      "typeHere": "اكتب هنا",
      "hintText": "انقر على أي نص لتعديله. انقر على مكان فارغ لإضافة نص جديد.",
      "hintDraw": "اسحب على الصفحة. انقر على عنصر أضفته لتعديله.",
      "hintMark": "انقر حيث تريد وضع العلامة.",
      "hintField": "انقر أو اسحب في المكان المخصص للكتابة.",
      "hintLink": "انقر على سطر نص أو اسحب فوق منطقة لإضافة رابط إليها.",
      "apply": "تطبيق التعديلات",
      "opening": "جارٍ فتح الملف...",
      "openFailed": "تعذر فتح هذا الملف.",
      "needsPassword": "هذا الملف يطلب كلمة مرور. أزلها بأداة فتح قفل PDF ثم حاول مرة أخرى.",
      "pageFailed": "تعذر عرض هذه الصفحة. أغلق علامات تبويب أخرى وافتح الملف من جديد.",
      "saveFailed": "تعذر حفظ الملف.",
      "download": "تنزيل مرة أخرى",
      "saved": "تم الحفظ باسم {name}.",
      "scanNote": "هذه الصفحة ممسوحة ضوئيًا، لذا فإن نصها جزء من الصورة. يمكنك إخفاؤه والكتابة فوقه. لجعل النص قابلاً للبحث استخدم أداة استخراج النص من الصور.",
      "coveredNote": "في الصفحة {pages} جزء مما حذفته أمكن تغطيته فقط. لن يظهر، لكنه ما زال داخل الملف.",
      "signedNote": "كان هذا الملف يحمل توقيعًا رقميًا. أي تعديل يجعل التوقيع غير صالح.",
      "fieldNote": "تعذر ملء هذه الحقول: {names}.",
      "closeConfirm": "هل تريد إغلاق هذا الملف؟ لم يتم حفظ تعديلاتك.",
      "badPicture": "تعذر فتح هذه الصورة. جرّب ملف JPG أو PNG أو WebP أو HEIC."
    },
    "sign": {
      "newSignature": "توقيع جديد",
      "drawTab": "رسم التوقيع",
      "typeTab": "كتابة بالخط",
      "uploadTab": "رفع صورة",
      "clearBtn": "مسح",
      "signBtn": "توقيع وتحميل PDF",
      "signing": "جاري تطبيق التوقيعات...",
      "undoStroke": "تراجع عن الخط",
      "namePlaceholder": "اسمك",
      "choosePicture": "اختر صورة لتوقيعك",
      "removePaper": "إزالة الورق خلف الحبر",
      "cancel": "إلغاء",
      "useSignature": "استخدام التوقيع",
      "emptySignature": "لا يوجد ما يمكن استخدامه بعد. ارسم أكثر قليلاً.",
      "badPicture": "تعذر فتح هذه الصورة. جرّب ملف JPG أو PNG أو WebP أو HEIC.",
      "insertSaved": "إدراج المحفوظ",
      "forgetSaved": "حذف التوقيع المحفوظ",
      "date": "التاريخ",
      "check": "علامة صح",
      "watermark": "علامة مائية على كل صفحة (اختياري)",
      "watermarkPlaceholder": "مثال: مسودة أو سري",
      "record": "إضافة صفحة سجل التوقيع",
      "recordHint": "صفحة أخيرة فيها اسم الملف والتاريخ وبصمة SHA-256 للملف الأصلي. ليست توقيعًا بشهادة رقمية.",
      "hintEmpty": "أضف توقيعًا أو تاريخًا أو علامة صح إلى هذه الصفحة.",
      "hintMove": "اسحب للتحريك. اسحب الزاوية لتغيير الحجم.",
      "fingerprint": "بصمة SHA-256 للملف الموقّع. تتغير إذا عدّل أحد الملف، لذا احتفظ بها مع نسختك."
    },
    "convert": {
      "convertBtn": "تحويل إلى {format}",
      "converting": "جاري تحويل الملف...",
      "downloadBtn": "تحميل الملف المحول",
      "chooseFormat": "حدد صيغة التحويل المطلوبة",
      "toPdfDesc": "يحافظ على الصفحات والأنماط والصور والجداول والرسوم البيانية",
      "wordDesc": "نص وعناوين وجداول وأعمدة وصور قابلة للتعديل",
      "excelDesc": "جداول في خلايا بأرقام وتواريخ حقيقية، دون الصور",
      "slidesDesc": "شريحة لكل صفحة بمربعات نص قابلة للتعديل وصور",
      "textDesc": "نص كل صفحة بترتيب القراءة",
      "flatLabel": "PDF مسطح",
      "flatDesc": "تصبح الحقول المملوءة جزءا من الصفحة (ليس PDF/A معتمدا)",
      "opening": "جار فتح الملف...",
      "readingPage": "قراءة الصفحة {page} من {total}...",
      "loadingOcr": "تحميل محرك OCR وبيانات اللغة... {percent}%",
      "ocrPage": "الصفحة {page} من {total}: قراءة النص من الصورة (OCR)...",
      "writing": "جار إنشاء الملف...",
      "done": "تم. الملف \"{name}\" في التنزيلات.",
      "ocrNote": "الصفحات المقروءة عبر OCR ({languages}): {pages}. راجع هذا النص.",
      "unreadPicture": "صفحات غير واضحة بقيت صورا: {pages}.",
      "unreadText": "صفحات غير واضحة: {pages}. قارنها بملف PDF.",
      "skippedImages": "صور لم تُضف لأن المتصفحات لا تفتح صيغتها (WMF أو EMF أو TIFF): {count}.",
      "hiddenSlides": "شرائح مخفية لم تُضف: {count}.",
      "noFields": "لا يحتوي هذا الملف على حقول نموذج، لذلك لم يتغير شكله.",
      "oldFormat": "لا يمكن فتح الملفات بالصيغة القديمة .{old} هنا. افتح الملف في Microsoft Office أو LibreOffice واحفظه بصيغة .{new} ثم حوّله.",
      "otherFormat": "لا يمكن فتح ملفات .{ext} هنا. احفظ الملف بصيغة .{new} في البرنامج الأصلي ثم حوّله.",
      "scanLanguage": "لغة الصفحات الممسوحة",
      "detectLanguage": "كشف تلقائي",
      "scanHint": "تُستخدم لقراءة النص في الصفحات الممسوحة والصور.",
      "cancel": "إلغاء"
    },
    "imagesToPdf": {
      "convertBtn": "تحويل الصور إلى PDF",
      "converting": "جاري إنشاء ملف PDF...",
      "pageSize": "حجم الصفحة",
      "fitImage": "مطابقة لحجم الصورة",
      "standardA4": "مقاس A4 القياسي",
      "orientation": "الاتجاه",
      "auto": "تلقائي",
      "portrait": "عمودي",
      "landscape": "أفقي",
      "margins": "الهوامش",
      "none": "بدون",
      "small": "صغيرة",
      "large": "كبيرة",
      "preview": "معاينة",
      "pageOf": "الصفحة {n} من {total}",
      "order": "اسحب الصور لترتيبها أو استخدم الأسهم.",
      "opening": "جارٍ فتح {n} من {total}…",
      "unreadable": "تعذّر فتح {files}. الملف تالف أو ليس صورة يستطيع متصفحك قراءتها.",
      "shrinking": "جارٍ تصغير الصورة {n} من {total} للبقاء تحت {size} كيلوبايت…",
      "saved": "تم حفظ {name}. الصفحات: {count}. الحجم: {size}.",
      "under": "الحجم أقل من {size} كيلوبايت.",
      "missed": "تعذّر جعل الملف أصغر من {limit} كيلوبايت. أصغر نسخة حجمها {size}. جرّب عددًا أقل من الصور."
    },
    "pdfToImages": {
      "convertBtn": "تحويل إلى صور",
      "converting": "جاري استخراج الصفحات...",
      "downloadZip": "تحميل الكل كملف ZIP",
      "format": "صيغة الصور"
    },
    "watermark": {
      "applyBtn": "تطبيق العلامة المائية والتحميل",
      "applying": "جاري ختم الصفحات...",
      "watermarkTextLabel": "نص العلامة المائية",
      "pageNumbersLabel": "ترقيم الصفحات"
    },
    "sanitize": {
      "sanitizeBtn": "تنظيف وتحميل PDF",
      "sanitizing": "جاري إزالة البيانات الوصفية...",
      "cleanSuccess": "تم تنظيف وحذف جميع البيانات الوصفية المخفية بنجاح!"
    }
  },
  "trust": {
    "title": "مصمم لتحقيق أعلى درجات الأمان والسرعة والسهولة",
    "subtitle": "بنية متكاملة تعمل بالكامل داخل المتصفح تلغي ثغرات الخصوصية وتمنحك أداءً فائق الجودة والسرعة.",
    "zeroUploads": "بدون رفع إلى أي خادم",
    "zeroUploadsDesc": "تتم قراءة المستندات وتعديلها ومعالجتها داخل ذاكرة متصفحك. لا تلمس ملفاتك أي خوادم خارجية.",
    "speed": "سرعة معالجة فورية",
    "speedDesc": "مدعوم بمحركات PDF.js و Canvas. تبدأ المعالجة مباشرة وبدون أي انتظار أو طوابير.",
    "privacy": "أمان بمستوى مصرفي",
    "privacyDesc": "مثالي للمستندات الطبية والقانونية والمالية حيث تكون حماية الخصوصية أمراً إجبارياً وأساسياً.",
    "portability": "دعم شامل لجميع الأجهزة",
    "portabilityDesc": "يعمل بسلاسة عبر جميع المتصفحات الحديثة على الهواتف وأجهزة الكمبيوتر والأجهزة اللوحية دون الحاجة لتثبيت أي برامج."
  },
  "formats": {
    "title": "دعم شامل لمختلف صيغ المستندات",
    "subtitle": "معالجة فائقة السرعة لأهم معايير وصيغ المستندات الإدارية والمكتبية مباشرة داخل متصفحك.",
    "badge": "محرك معالجة شامل"
  },
  "footer": {
    "desc": "أدوات PDF خاصة تعمل داخل متصفحك. معالجة المستندات الحساسة في ذاكرة الجهاز دون رفعها إلى أي خادم خارجي.",
    "rights": "جميع الحقوق محفوظة. أدوات PDF آمنة وتعمل 100% داخل جهازك دون رفع أي ملفات.",
    "organize": "تنظيم PDF",
    "convert": "تحويل PDF",
    "editScan": "المسح والتعديل"
  }
},
};
