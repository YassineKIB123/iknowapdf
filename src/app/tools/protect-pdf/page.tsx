"use client";

import React, { useState } from "react";
import { Ban, Eye, EyeOff, KeyRound, LockKeyhole, Shuffle } from "lucide-react";
import { FileDropzone } from "@/components/tools/FileDropzone";
import { ToolLayout, type HowTo } from "@/components/tools/ToolLayout";
import { Check, ErrorNote, Field, FileHeader, Finished, inputClass, MainButton, messageOf, namedAfter, Note, pages, Panel, QuietButton, fileSize, Workspace } from "@/components/tools/parts";
import { usePdf } from "@/components/tools/parts/usePdf";
import { downloadBlob } from "@/lib/pdf/pdf-utils";
import { checkProtection, protectPdf, randomPassword, type Protection } from "@/lib/pdf/protect-pdf";

const NOTHING: Protection = { password: "", ownerPassword: "", blockPrinting: false, blockCopying: false, blockEditing: false, allowForms: false };

const HOW_TO: HowTo = {
  heading: "How to password protect a PDF",
  steps: [
    { title: "Add the PDF", text: "Drop the file into the box above or choose it from your device. It is opened in your browser and not uploaded." },
    { title: "Set a password", text: "Type it twice, or let the tool suggest one. If everyone may read the file but not print, copy or change it, leave the password empty and tick the limits." },
    { title: "Download the protected copy", text: "Click 'Protect & download' and open the new file once to try the password. Send the password separately from the file." },
  ],
};

const FAQS = [
  {
    question: "How do I put a password on a PDF?",
    answer:
      "Add the PDF, type the password twice and click 'Protect & download'. You get a copy that asks for that password every time it is opened. Your original file stays as it was.",
  },
  {
    question: "How strong is the encryption?",
    answer:
      "The copy is encrypted with 256-bit AES, the strongest method the PDF format has. How safe the file is then depends on the password: a long one that nobody can guess is what counts. Every current PDF reader can open it, including Adobe Reader, Chrome, Edge, Preview and phones.",
  },
  {
    question: "What if I forget the password?",
    answer:
      "Then the protected copy can't be opened again, not by us either. The password is never sent to us or saved. Keep the original file or write the password down somewhere safe.",
  },
  {
    question: "Can I block printing or copying without a password to open the file?",
    answer:
      "Yes. Leave the password empty and choose what to block. Adobe Reader and most other readers respect these limits, but some programs ignore them. If the content has to stay private, set a password to open the file.",
  },
  {
    question: "Does the quality of the PDF change?",
    answer: "No. Pages, text, links, bookmarks and form fields stay exactly as they are. Only the encryption is added. If the PDF has a digital signature, that signature will no longer be valid, because the file has changed.",
  },
  {
    question: "Is my PDF or password uploaded?",
    answer: "No. The file is encrypted inside your browser with the open-source qpdf engine. Neither the PDF nor the password is sent to a server.",
  },
];

export default function ProtectPdfPage() {
  const { open, opening, error, setError, openFile, close } = usePdf();
  const [protection, setProtection] = useState(NOTHING);
  const [again, setAgain] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ data: Uint8Array; name: string } | null>(null);

  const change = (part: Partial<Protection>) => {
    setProtection((now) => ({ ...now, ...part }));
    setResult(null);
    setError(null);
  };
  const reset = () => {
    close();
    setProtection(NOTHING);
    setAgain("");
    setResult(null);
  };
  const suggest = () => {
    const password = randomPassword(14);
    change({ password });
    setAgain(password);
    setShown(true);
  };

  const { password, blockPrinting, blockCopying, blockEditing } = protection;
  const limits = blockPrinting || blockCopying || blockEditing;
  const signed = open && new TextDecoder("latin1").decode(open.bytes).includes("/ByteRange");

  const protect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!open) return;
    const problem = password && password !== again ? "The two passwords aren't the same. Type them again." : checkProtection(protection);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const data = await protectPdf(open.bytes, protection);
      const name = namedAfter(open.file.name, "_protected");
      downloadBlob(data, name);
      setResult({ data, name });
    } catch (reason) {
      setError(messageOf(reason, "This PDF couldn't be protected."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ToolLayout
      toolId="protectPdf"
      title="Protect PDF – Add a Password"
      description="Lock a PDF with a password, or block printing, copying and editing. The file is encrypted in your browser and never uploaded."
      howTo={HOW_TO}
      faqs={FAQS}
    >
      <div className="space-y-5">
        {!open && (
          <>
            <FileDropzone accept="application/pdf,.pdf" onFilesSelected={openFile} />
            {error && !opening && <ErrorNote>{error}</ErrorNote>}
          </>
        )}
        {open && (
          <Workspace>
            <FileHeader name={open.file.name} detail={`${fileSize(open.file.size)} • ${pages(open.pdf.numPages)}`} onClose={reset} disabled={busy} />
            <form onSubmit={protect} className="space-y-5">
              <div className="grid gap-4 md:grid-cols-2">
                <Panel title="Password to open the PDF" icon={KeyRound}>
                  <Field label="Password">
                    <span className="relative block">
                      <input
                        type={shown ? "text" : "password"}
                        value={password}
                        onChange={(e) => change({ password: e.target.value })}
                        autoComplete="new-password"
                        autoCapitalize="off"
                        spellCheck={false}
                        disabled={busy}
                        className={`${inputClass} pr-11 font-mono`}
                      />
                      <button
                        type="button"
                        onClick={() => setShown(!shown)}
                        aria-label={shown ? "Hide password" : "Show password"}
                        className="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </span>
                  </Field>
                  <Field label="Type it again" hint={password && password.length < 8 ? "Short passwords can be guessed by a computer. Eight characters or more is safer." : undefined}>
                    <input
                      type={shown ? "text" : "password"}
                      value={again}
                      onChange={(e) => {
                        setAgain(e.target.value);
                        setError(null);
                      }}
                      autoComplete="new-password"
                      autoCapitalize="off"
                      spellCheck={false}
                      disabled={busy}
                      className={`${inputClass} font-mono`}
                    />
                  </Field>
                  <QuietButton icon={Shuffle} label="Suggest a password" onClick={suggest} disabled={busy} />
                </Panel>
                <Panel title="Limits (optional)" icon={Ban}>
                  <Check label="Block printing" checked={blockPrinting} disabled={busy} onChange={(on) => change({ blockPrinting: on })} />
                  <Check label="Block copying text and pictures" checked={blockCopying} disabled={busy} onChange={(on) => change({ blockCopying: on })} />
                  <Check label="Block changes" checked={blockEditing} disabled={busy} onChange={(on) => change({ blockEditing: on })} />
                  {blockEditing && (
                    <div className="ps-6">
                      <Check label="Form fields can still be filled in" checked={protection.allowForms} disabled={busy} onChange={(on) => change({ allowForms: on })} />
                    </div>
                  )}
                  {limits && (
                    <>
                      <Field label="Password to lift the limits (optional)" hint="Leave it empty if nobody needs to lift them.">
                        <input
                          type={shown ? "text" : "password"}
                          value={protection.ownerPassword}
                          onChange={(e) => change({ ownerPassword: e.target.value })}
                          autoComplete="new-password"
                          autoCapitalize="off"
                          spellCheck={false}
                          disabled={busy}
                          className={`${inputClass} font-mono`}
                        />
                      </Field>
                      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                        Adobe Reader and most readers respect these limits, but some programs ignore them. To keep the content private, set a password to open the PDF.
                      </p>
                    </>
                  )}
                </Panel>
              </div>
              {signed && <Note tone="warning">This PDF has a digital signature. Adding a password changes the file, so the signature will show as invalid in the copy.</Note>}
              {error && <ErrorNote>{error}</ErrorNote>}
              {!result && <MainButton submit icon={LockKeyhole} label="Protect & download" busy={busy} busyLabel="Encrypting…" />}
            </form>
            {result && (
              <Finished
                message={password ? `"${result.name}" has been downloaded. It opens only with your password.` : `"${result.name}" has been downloaded with the limits you chose.`}
                onDownload={() => downloadBlob(result.data, result.name)}
                onReset={reset}
                resetLabel="Protect another PDF"
              >
                {password && <Note>Keep the password somewhere safe. Nobody can recover it, and it isn&apos;t saved here.</Note>}
              </Finished>
            )}
          </Workspace>
        )}
      </div>
    </ToolLayout>
  );
}
