# Review follow-ups — dashboard-design-tokens

Source: `context/changes/dashboard-design-tokens/reviews/impl-review.md` (2026-11-14). Items deferred out of this change, to pick up in the named later change.

## F1 — /chat outline buttons: weaker hover after `class="dark"`

- **Where**: `src/components/assistant/ChatAssistant.tsx:78` ("Nowa rozmowa"), `src/components/assistant/DraftCard.tsx:79` ("Odrzuć"); cause in `src/components/ui/button.tsx:16`.
- **What**: the outline variant's `dark:bg-input/30 dark:hover:bg-input/50` beat the literal `bg-white/10 hover:bg-white/20` (`:is(.dark *)` is more specific, and tailwind-merge doesn't dedupe across `dark:`). Resting 10% → 6% white, hover 20% → 10%.
- **Pick up in**: the `/chat` token-migration change. Remove the palette overrides from both buttons, let the variant and tokens drive them, then check hover at desktop width.
