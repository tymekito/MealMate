---
change_id: chat-assistant-scaffold
title: Szkielet asystenta czatu ze szkicami do zatwierdzenia
status: implementing
created: 2026-11-11
updated: 2026-11-11
archived_at: null
---

## Notes

Roadmap item F-02 (`context/foundation/roadmap.md`, GitHub issue #2). Unlocks S-05, S-06, S-07, S-08 (all chat commands).
Covers FR-021 (every assistant change is a draft the member approves) and the NFR "AI cost ≤ 10 USD/month for all users".

Deferred manual checks (Phase 2, commit without them, 2026-11-11):
- 2.5 — **brak klucza `ANTHROPIC_API_KEY`** (needs an API key from the Anthropic Console; claude.ai subscription does not include API access). Verify once the key is in `.dev.vars`, at the latest together with 3.9.
- 2.6, 2.7 — not run locally (Docker / local Supabase unavailable at the time). Re-run with `npx supabase start` + `npm run dev`.
