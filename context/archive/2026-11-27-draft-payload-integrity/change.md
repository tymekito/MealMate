---
change_id: draft-payload-integrity
title: Protect assistant drafts from changes after the member has seen the summary
status: archived
created: 2026-11-27
updated: 2026-11-27
archived_at: 2026-11-27T22:12:43Z
---

## Notes

Protect assistant drafts from being changed after the member has seen the summary. Today the owner can edit payload, summary, action and status of their own assistant_drafts row through REST (policies check only user_id = auth.uid(), no column limits), so a still-valid edited payload is executed by add_recipe while the draft card shows the old summary; applied can be reset to pending and re-executed; a draft stuck in applying is never recovered. Pinned by the characterization tests in src/lib/assistant/drafts.integration.test.ts and test-plan section 6.6 (risk #5, PRD FR-021). Candidate approaches to evaluate: immutability of payload/summary/action after creation (trigger or column grants), one-way status transitions, payload hash or version checked at approval, recovery from applying. The characterization tests must then be updated deliberately into requirements.
