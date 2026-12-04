---
name: reschuhe-studio-ui
description: Audit or adapt ReSchuhe Studio OS operational interfaces to the approved light brand of reschuhe.de while keeping the app's real architecture, roles, data and workflows.
---

# Studio OS UI

Read `CLAUDE.md`, `AGENTS.md`, `03-Documentation/03-Design-System/` and the actual source first. Never open `02-Studio-Data/`, SQLite files, `.env*`, backups or customer photos.

- Start read-only: git status, screen/token/component inventory (`src/app/globals.css`, `src/motion/motion-tokens.css`, `src/components/ui/controls.tsx`), role and data contracts, build/test commands.
- Preserve the original RS, Onest Variable and the approved light palette. No cinematic public-site scenes, landing blocks, decorative canvas, book, Atlas or paper pin in operational UI. Do not copy the site's CSS.
- Preserve RS/AS links, acceptance immutability, roles and permission checks, one active item visit, integer-cent prices, local-only data. Never invent statuses or workflows; never change data model, price, tax or rights for appearance. E-Kasse stays separate.
- Change visuals through `--rs-os-*` tokens first. One bounded screen at a time with before/after, keyboard, empty, error and loading states, DE and RU, reduced motion. Owner approves before implementation.
- Synthetic fixtures only. After changes run the relevant checks and, for a stage, `npm run verify` in `01-Application`; report failures and anything NOT VERIFIED honestly.
