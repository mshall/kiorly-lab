import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { PickRequest, WebHost } from "@kiorly/document-capture/web";
import { captureErrorText, captureLocaleFromLanguage, importLabDocument, importModeForLabSlot, isDocumentCaptureSdkEnabled, legacyAcceptForLabSlot } from "./document-capture";

/** Synthetic bytes only. */
const bytes = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 255);
const mk = (name: string, type: string, n: number, seed: number) => new File([bytes(n, seed) as BlobPart], name, { type, lastModified: 1_700_000_000_000 });
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
function fakeHost(files: File[] | null) {
  const picks: PickRequest[] = [];
  const host: WebHost = { cameraCapture: false, pickFiles: async (req) => { picks.push(req); return files; }, createObjectUrl: () => "blob:fake", revokeObjectUrl: () => undefined, makeFile: (b, mime) => new File([b as BlobPart], "x", { type: mime }) };
  return { host, picks };
}

describe("Lab document slots (LB-01, LB-02)", () => {
  it("the licence is an ID document; the verification copy and any unknown slot are never transformable", () => {
    assert.equal(importModeForLabSlot("LICENCE"), "ID_DOCUMENT");
    for (const s of ["VERIFY_COPY", "", null, undefined, "toString", "__proto__", "SOMETHING_NEW"]) assert.equal(importModeForLabSlot(s as never), "GENERIC_FILE_IMPORT", String(s));
  });
  it("legacy accept lists equal the controls that were replaced (kill switch path)", () => {
    assert.equal(legacyAcceptForLabSlot("LICENCE"), ".pdf,.png,.jpg,.jpeg");
    assert.equal(legacyAcceptForLabSlot("VERIFY_COPY"), "application/pdf");
  });
  it("the kill switch is ON unless explicitly off", () => {
    for (const v of [undefined, "", "1", "true", "on", "x"]) assert.equal(isDocumentCaptureSdkEnabled(v), true, String(v));
    for (const v of ["0", "false", "OFF", " no "]) assert.equal(isDocumentCaptureSdkEnabled(v), false, String(v));
  });
  it("locale mapping keeps ar, en, fr, es and falls back to en", () => {
    assert.equal(captureLocaleFromLanguage("ar-EG"), "ar");
    assert.equal(captureLocaleFromLanguage("fr_CA"), "fr");
    assert.equal(captureLocaleFromLanguage("es"), "es");
    assert.equal(captureLocaleFromLanguage("de"), "en");
    assert.equal(captureLocaleFromLanguage(undefined), "en");
  });
});

describe("importLabDocument", () => {
  it("LB-01: the verification copy comes back byte-identical (same SHA-256) with its name and type, generic import mode", async () => {
    const f = mk("report.pdf", "application/pdf", 4096, 5);
    const { host, picks } = fakeHost([f]);
    const r = await importLabDocument({ slot: "VERIFY_COPY", locale: "en", sdkEnabled: true }, host);
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.file.name, "report.pdf");
    assert.equal(r.file.type, "application/pdf");
    assert.equal(sha(new Uint8Array(await r.file.arrayBuffer())), sha(bytes(4096, 5)));
    assert.equal(picks.length, 1);
    assert.equal(picks[0]!.multiple, false);
  });
  it("LB-02: the licence is picked through the SDK, one file, bytes untouched", async () => {
    const f = mk("licence.png", "image/png", 2048, 9);
    const { host, picks } = fakeHost([f]);
    const r = await importLabDocument({ slot: "LICENCE", locale: "ar", sdkEnabled: true }, host);
    assert.ok(r.ok);
    if (r.ok) assert.equal(sha(new Uint8Array(await r.file.arrayBuffer())), sha(bytes(2048, 9)));
    assert.equal(picks.length, 1);
  });
  it("a cancelled chooser is silent (cancelled, no code)", async () => {
    const r = await importLabDocument({ slot: "LICENCE", locale: "en", sdkEnabled: true }, fakeHost(null).host);
    assert.deepEqual(r, { ok: false, cancelled: true, code: null });
  });
  it("a file type the SDK does not accept for the licence is refused with a code (no upload)", async () => {
    const r = await importLabDocument({ slot: "LICENCE", locale: "en", sdkEnabled: true }, fakeHost([mk("x.txt", "text/plain", 20, 1)]).host);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.cancelled, false);
  });
  it("kill switch off: the previous accept list is used and the file passes through untouched", async () => {
    const f = mk("licence.pdf", "application/pdf", 64, 2);
    const { host, picks } = fakeHost([f]);
    const r = await importLabDocument({ slot: "LICENCE", locale: "en", sdkEnabled: false }, host);
    assert.ok(r.ok);
    assert.equal(picks[0]!.accept, ".pdf,.png,.jpg,.jpeg");
    if (r.ok) assert.equal(r.file, f);
  });
  it("a host that throws is an INTERNAL code, never an exception, and never leaks the file name", async () => {
    const host: WebHost = { ...fakeHost(null).host, pickFiles: async () => { throw new Error("secret-name.pdf"); } };
    const r = await importLabDocument({ slot: "VERIFY_COPY", locale: "en", sdkEnabled: true }, host);
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(!JSON.stringify(r).includes("secret-name"));
  });
  it("error text is translated per locale and falls back to INTERNAL", () => {
    assert.notEqual(captureErrorText("ar", "MIME_NOT_ALLOWED"), captureErrorText("en", "MIME_NOT_ALLOWED"));
    assert.equal(captureErrorText("en", "NOPE"), captureErrorText("en", "INTERNAL"));
  });
});

describe("Lab screens", () => {
  const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
  it("LB-01 and LB-02: no raw file input, slot through the SDK picker", () => {
    const portal = src("../features/portal/DoctorPortalPage.tsx");
    const connect = src("../features/kiorly/KiorlyConnectPage.tsx");
    assert.doesNotMatch(portal, /type=["']file["']/);
    assert.doesNotMatch(connect, /type=["']file["']/);
    assert.match(portal, /pickLabDocument\("VERIFY_COPY"/);
    assert.match(connect, /pickLabDocument\("LICENCE"/);
  });
  it("A-09: no console output in the new module", () => assert.doesNotMatch(src("./document-capture.ts"), /console\./));
});
