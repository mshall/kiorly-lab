import { CAPTURE_LOCALES, CAPTURE_STRINGS, CaptureError, type CaptureLocale, type CaptureMode, type CaptureStringKey } from "@kiorly/document-capture";
import { createDomWebHost, createWebCapture, type DomEnv, type WebFileLike, type WebHost } from "@kiorly/document-capture/web";

/**
 * DC-10 Lab rows LB-01 and LB-02: the two Lab upload pickers on the shared Document Capture SDK import path.
 *
 * - LICENCE (Connect to Kiorly, LB-02): a paper licence, SDK mode ID_DOCUMENT.
 * - VERIFY_COPY (public report verification, LB-01): the holder picks the PDF copy of an issued report and the page hashes it with SHA-256 to compare it with
 *   the sealed report. A single changed byte would report a false mismatch, so this slot imports with GENERIC_FILE_IMPORT (no transformation of any kind).
 * Any unknown slot is treated like VERIFY_COPY: ambiguous means original. The chooser must be opened from the click handler.
 */
export type LabDocumentSlot = "LICENCE" | "VERIFY_COPY";

const MODE_BY_SLOT: Readonly<Record<LabDocumentSlot, CaptureMode>> = { LICENCE: "ID_DOCUMENT", VERIFY_COPY: "GENERIC_FILE_IMPORT" };
/** Accept list of the control each slot replaced (kill-switch path, `VITE_DOCUMENT_CAPTURE_SDK=0`). */
const LEGACY_ACCEPT_BY_SLOT: Readonly<Record<LabDocumentSlot, string>> = { LICENCE: ".pdf,.png,.jpg,.jpeg", VERIFY_COPY: "application/pdf" };

const isSlot = (s: unknown): s is LabDocumentSlot => typeof s === "string" && Object.prototype.hasOwnProperty.call(MODE_BY_SLOT, s);
export const importModeForLabSlot = (slot: LabDocumentSlot | null | undefined): CaptureMode => (isSlot(slot) ? MODE_BY_SLOT[slot] : "GENERIC_FILE_IMPORT");
export const legacyAcceptForLabSlot = (slot: LabDocumentSlot): string => LEGACY_ACCEPT_BY_SLOT[slot];

/** Build-time kill switch (default ON): `VITE_DOCUMENT_CAPTURE_SDK=0` (or false, off, no) restores the previous chooser on the next build. */
export function isDocumentCaptureSdkEnabled(raw: unknown): boolean {
  if (typeof raw !== "string") return true;
  const v = raw.trim().toLowerCase();
  return !(v === "0" || v === "false" || v === "off" || v === "no");
}

export function captureLocaleFromLanguage(lang: string | undefined | null): CaptureLocale {
  const base = (lang ?? "").toLowerCase().split(/[-_]/)[0];
  return (CAPTURE_LOCALES as readonly string[]).includes(base) ? (base as CaptureLocale) : "en";
}

export const captureText = (locale: CaptureLocale, key: CaptureStringKey): string => CAPTURE_STRINGS[locale][key];

export function captureErrorText(locale: CaptureLocale, code: string | null | undefined): string {
  const key = `documentCapture.error.${code ?? "INTERNAL"}` as CaptureStringKey;
  return CAPTURE_STRINGS[locale][key] ?? CAPTURE_STRINGS[locale]["documentCapture.error.INTERNAL"];
}

export type ImportLabDocumentRequest = { slot: LabDocumentSlot; locale: CaptureLocale; sdkEnabled: boolean };
export type ImportLabDocumentResult = { ok: true; file: File } | { ok: false; cancelled: boolean; code: string | null };
type NamedFile = WebFileLike & { name?: string; lastModified?: number };

const extensionFor = (mime: string): string => ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" } as Record<string, string>)[mime] ?? "bin";

/**
 * Opens the chooser and returns one file. The SDK hands the bytes through its temp store without changing a byte; the original name, type and modified
 * time are restored from the chooser result. Never throws and never logs: failures come back as an SDK error code for `captureErrorText`.
 */
export async function importLabDocument(req: ImportLabDocumentRequest, host: WebHost): Promise<ImportLabDocumentResult> {
  if (!req.sdkEnabled) {
    try {
      const files = await host.pickFiles({ accept: legacyAcceptForLabSlot(req.slot), multiple: false });
      const f = files?.[0] as unknown as File | undefined;
      return f ? { ok: true, file: f } : { ok: false, cancelled: true, code: null };
    } catch {
      return { ok: false, cancelled: false, code: "INTERNAL" };
    }
  }
  const picked: NamedFile[] = [];
  const recording: WebHost = {
    ...host,
    pickFiles: async (r, s) => {
      const files = await host.pickFiles(r, s);
      if (files) picked.push(...(files as readonly NamedFile[]));
      return files;
    },
  };
  const cap = createWebCapture({ host: recording, random: { bytes: (n) => crypto.getRandomValues(new Uint8Array(n)) } });
  const requestId = crypto.randomUUID();
  const run = cap.adapter.importFiles({ requestId, mode: importModeForLabSlot(req.slot), maxPages: 1, allowGalleryImport: true, locale: req.locale });
  try {
    const outcome = await run;
    if (outcome.status === "CANCELLED") return { ok: false, cancelled: true, code: null };
    if (outcome.status === "FAILED") return { ok: false, cancelled: outcome.error.code === "CANCELLED_BY_USER", code: outcome.error.code };
    const page = outcome.pages[0];
    if (!page) return { ok: false, cancelled: true, code: null };
    const data = await cap.store.read(page.file, 0, page.byteSize);
    const src = outcome.pages.length === picked.length ? picked[0] : undefined;
    return { ok: true, file: new File([data as BlobPart], src?.name || `upload.${extensionFor(page.mime)}`, { type: src?.type || page.mime, lastModified: src?.lastModified ?? Date.now() }) };
  } catch (e) {
    return { ok: false, cancelled: false, code: e instanceof CaptureError ? e.code : "INTERNAL" };
  } finally {
    await cap.adapter.release(requestId);
  }
}

const SDK_ENABLED = isDocumentCaptureSdkEnabled(import.meta.env?.VITE_DOCUMENT_CAPTURE_SDK);

/** Browser entry: call it directly from the click handler so the chooser opens inside the user gesture. */
export function pickLabDocument(slot: LabDocumentSlot, language: string | undefined | null): Promise<ImportLabDocumentResult & { locale: CaptureLocale }> {
  const locale = captureLocaleFromLanguage(language);
  const host = createDomWebHost({ document, URL, Blob, cameraCapture: false } as unknown as DomEnv);
  return importLabDocument({ slot, locale, sdkEnabled: SDK_ENABLED }, host).then((r) => ({ ...r, locale }));
}
