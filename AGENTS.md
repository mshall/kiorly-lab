# Agents

<!-- kiorex-handoff:begin -->
## Kiorex and Kiorly: read the workspace handoff first
- Start with `_docs/LLM_HANDOFF.md` in the workspace repo `mshall/kiorex-workspace` (canonical handoff), then its `AGENT_ONBOARDING_PROMPT.md`, and the engine, event and flow registries in `platform/traceability/`.
- This repo: Kiorly Lab. Push to `main` → green **CI** → **Deploy to kx-test**. Do not run full local suites/`deploy.sh` as a push tax. Map: workspace `_docs/environments/GITHUB_ACTIONS_KX_TEST_DEPLOY.md`. On-demand: `npm test`, `npm run typecheck` (private DB, API port 3200). Analyzers are simulator or fixture only.
- Rules: no laptop AWS deploy polls, no real credentials or PHI, providers stay mock, never touch Dr Ahmed's live data, additive migrations, evidence labels only, fetch and rebase before pushing, never force-push.
<!-- kiorex-handoff:end -->
