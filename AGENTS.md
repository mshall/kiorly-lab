# Agents

<!-- kiorex-handoff:begin -->
## Kiorex and Kiorly: read the workspace handoff first
- Start with `_docs/LLM_HANDOFF.md` in the workspace repo `mshall/kiorex-workspace` (canonical handoff), then its `AGENT_ONBOARDING_PROMPT.md`, and the engine, event and flow registries in `platform/traceability/`.
- This repo: Kiorly Lab. Green `CI` on `main` → **Deploy to kx-test**. Prefer Actions over laptop docker/deploy polls. Map: workspace `_docs/environments/GITHUB_ACTIONS_KX_TEST_DEPLOY.md`. Test: `npm test` (prepares a test DB, API port 3200), `npm run typecheck`. Analyzers are simulator or fixture only.
- Rules: no laptop AWS deploy polls, no real credentials or PHI, providers stay mock, never touch Dr Ahmed's live data, additive migrations, evidence labels only, fetch and rebase before pushing, never force-push.
<!-- kiorex-handoff:end -->
