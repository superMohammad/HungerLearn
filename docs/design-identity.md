# Design identity: "HungerLearn light identity"

Mandatory visual identity for all UI work in `web/`. Light only — there is no dark theme and no
deep-brown background blocks. The colours come from HungerStation (hungerstation.com): yellow
`#FFD700` as the accent, brown `#471C09` / `#5E2D20` as ink and brand. Arabic-first RTL, logo top-right
in both languages. Tokens live in `web/src/app/globals.css`; this file is the rule for using them.

## Palette

| Token | Value | Use |
|---|---|---|
| `--bg` | `#FFFCF3` | Page background: warm near-white. Never pure white, never brown. |
| `--surface` | `#FFFFFF` | Cards, panels, the footer band, chips over photos. The sticky header is `--bg` at 95 %. |
| `--surface-2` | `#FFF6D6` | Secondary surfaces: tinted bands (landing journey), hover washes, meter tracks. |
| `--line` | `#F0E4C4` | Hairline borders and dividers between light surfaces. |
| `--ink` | `#471C09` | Primary text and headings. |
| `--ink-soft` | `#7A4A3A` | Secondary text, captions, body copy. |
| `--brand` | `#5E2D20` | Brand colour: links, step numbers, emphasis, primary button fill (`text-bg` on it). |
| `--accent` | `#FFD700` | HungerStation yellow: rules, dots, highlights, the CTA band. Text on it is `--on-accent`. |
| `--accent-strong` | `#F5C400` | Hover/pressed state of accent fills. |
| `--on-accent` | `#471C09` | The only text colour allowed on yellow. White on `#FFD700` is forbidden. |
| `--ember` / `--ember-bg` | `#B23C0B` / `#FDE6D8` | Warning tone: warm ember on a pale wash, always with a label and icon. |
| `--focus` | `#5E2D20` | Visible focus ring. |

Rules:

- Brown is ink and brand, never a background block. Bands that were deep brown are now light
  (`--surface` or `--surface-2`) with a yellow (`--accent`) rule.
- Every text/background pair meets WCAG AA (≥ 4.5:1 for body text). Check new pairs before shipping.
- Photos are optional and decorative (`web/public/brand/photos/`). When text sits over a photo, put a
  light scrim under it (`bg-gradient-to-t from-bg via-bg/80 to-transparent`) so the text stays on light.
- No other hues: no generic blue, no purple gradients, no traffic-light red/yellow/green sentiment.

## Typography

- UI: **IBM Plex Sans Arabic** (`--font-sans`), the open face closest to HungerStation's commercial
  Arabic grotesque; it carries the Latin set for the English UI. No Inter, Roboto or system-font primary.
- Numbers: **IBM Plex Mono** with tabular figures via the `.num` class. Every metric, count, percentage
  and score uses it, slightly larger than surrounding text.
- Quoted source text (SOP clauses): **Noto Naskh Arabic** via `.source-quote`, serif, generous line
  height. Training content stays in its document's language and renders with `dir="auto"`.

## Layout and direction

- Arabic-first RTL. Use logical properties and Tailwind logical utilities (`start`/`end`, `ms`/`me`,
  `ps`/`pe`); never hard-code left/right. The logo stays top-right in both languages.
- Generous padding; cards breathe. Group related content with a background shift (`--surface-2`) or a
  hairline (`--line`), not heavy borders.
- Detail views are **slide-in panels** from the inline-end side (`.panel-enter`), never modal popups.
- Minimum touch target 44 px (`min-h-11` and up). Visible `:focus-visible` ring on every interactive
  element. Respect `prefers-reduced-motion` (animations and transitions off).

## Status and data

- Every state carries a **text label and an icon**; colour alone never conveys meaning.
- No pie charts and no word clouds. Prefer horizontal bars/meters (`.num` + `bg-brand` fill) with the
  value and total shown as text.
- Warnings use the ember tone with a label; success uses a check icon with a label, not green.

## Copy

- One short sentence per message. Native professional Saudi Arabic (and native English), never
  word-by-word translation. UI strings live only in `web/src/lib/i18n/ar.ts` and `en.ts`.
- Errors name what happened and what to do next; technical detail goes behind a collapsed toggle.
