/**
 * Protect PDF: encrypts with qpdf (AES-256). The pages aren't touched. The result is opened again
 * with pdf.js before it is handed over, so that nobody is locked out by a file that went wrong.
 */
import { checkPassword, inspectPdfLock } from "./unlock-pdf";
import { runQpdf } from "./qpdf";

export interface Protection {
  /** Needed to open the file. "" when the file opens for everybody. */
  password: string;
  /** Needed to lift the limits. "" for a random one nobody knows. */
  ownerPassword: string;
  blockPrinting: boolean;
  blockCopying: boolean;
  blockEditing: boolean;
  /** With `blockEditing`: form fields can still be filled in. */
  allowForms: boolean;
}

export class ProtectError extends Error {}

/** The form Acrobat brings a typed password into. */
const settled = (password: string) => password.normalize("NFKC");
const tooLong = (password: string) => new TextEncoder().encode(settled(password)).length > 127;

/** What is wrong with the settings, or null. */
export function checkProtection(p: Protection): string | null {
  const limits = p.blockPrinting || p.blockCopying || p.blockEditing;
  if (!p.password && !limits) return "Enter a password, or choose something to block.";
  if (tooLong(p.password) || (limits && tooLong(p.ownerPassword))) return "That password is too long. Use up to 127 characters.";
  if (limits && p.password && settled(p.password) === settled(p.ownerPassword)) return "Use two different passwords. Otherwise everybody who can open the PDF can also lift the limits.";
  return null;
}

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** Random letters and digits without the ones that look alike. */
export function randomPassword(length: number): string {
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) if (byte < 256 - (256 % LETTERS.length) && out.length < length) out += LETTERS[byte % LETTERS.length];
  }
  return out;
}

export async function protectPdf(bytes: Uint8Array, p: Protection): Promise<Uint8Array> {
  const problem = checkProtection(p);
  if (problem) throw new ProtectError(problem);
  const user = settled(p.password);
  const limits = p.blockPrinting || p.blockCopying || p.blockEditing;
  const owner = limits ? settled(p.ownerPassword) || randomPassword(32) : user;
  const { code, output, log } = await runQpdf(
    [
      "--encrypt",
      `--user-password=${user}`,
      `--owner-password=${owner}`,
      "--bits=256",
      ...(p.blockPrinting ? ["--print=none"] : []),
      ...(p.blockCopying ? ["--extract=n"] : []),
      ...(p.blockEditing ? [`--modify=${p.allowForms ? "form" : "none"}`] : []),
      "--",
      "/in.pdf",
      "/out.pdf",
    ],
    bytes
  );
  if ((code !== 0 && code !== 3) || !output?.length) {
    if (/invalid password/i.test(log)) throw new ProtectError("This PDF already has a password. Remove it first with the Unlock PDF tool.");
    throw new ProtectError("This PDF couldn't be protected. The file may be damaged: try the Repair PDF tool first.");
  }
  const lock = await inspectPdfLock(output);
  const asExpected = user ? lock.kind === "needs-password" && (await checkPassword(output, user)) : lock.kind === "restricted" && lock.restrictions.length > 0;
  if (!asExpected) throw new ProtectError("The protected copy didn't pass its check, so it wasn't saved. Please try another password.");
  return output;
}
