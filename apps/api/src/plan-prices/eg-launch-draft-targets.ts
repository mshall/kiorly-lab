/**
 * Egypt launch draft list prices (EGP major units). NOT seeded — Lab PlanPrice stays empty until
 * Kiorly Ops proposes and a second publisher approves (maker-checker). Product editions remain LITE/PRO/CHAIN.
 * Display copy may use Basic/Advanced (see Kiorly site plan content).
 */
export const EG_LAUNCH_DRAFT_TARGETS = [
  { edition: "LITE", displayName: "Basic", marketCode: "EG", interval: "MONTHLY", currency: "EGP", amount: "499", visibility: "DRAFT", unit: "PER_BRANCH" },
  { edition: "PRO", displayName: "Advanced", marketCode: "EG", interval: "MONTHLY", currency: "EGP", amount: "999", visibility: "DRAFT", unit: "PER_BRANCH" },
] as const;
