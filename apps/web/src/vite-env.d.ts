/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Build id baked in by vite.config.ts (commit sha in CI); compared with /build-id.json by the new-version banner. */
  readonly VITE_BUILD_ID?: string;
  /** Kiorly Home origin (domain table, ADR-038) for the header "Switch workspace" link; dev falls back to http://localhost:5194, production shows no link without it. */
  readonly VITE_KIORLY_HOME_URL?: string;
  /** Full URL of the provider website workspace ("My Website"). Unset: no menu entry. */
  readonly VITE_MY_WEBSITE_URL?: string;
  /** Document Capture SDK pickers (LB-01, LB-02). Default ON; 0, false, off or no restores the previous file choosers on the next build. */
  readonly VITE_DOCUMENT_CAPTURE_SDK?: string;
}
