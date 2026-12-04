# Design tokens and the look switch

The shared design for Matron's apps lives in the public
[matron-design](https://github.com/Matronhq/matron-design) repository. This app uses it like
this:

- `design.lock` holds the one design commit the app is built against.
- `src/design/matron-tokens.css` is the web token file generated at that commit, committed as
  is. The build reads it from here and fetches nothing. It only declares `--matron-*` custom
  properties, so loading it changes nothing until a style uses them.
- The design's For you fixtures are copied under `test/fixtures/design/for-you/`; tests render
  every state from them.
- CI (`pnpm design:check`) checks the committed copies are byte-for-byte those at the pinned
  commit. To move to a newer design: change `design.lock`, run `pnpm design:sync`, commit all.

## New-look code

- `src/journal/new/primitives/`: the shared primitives and their gallery entries.
- `src/journal/new/<screen>/`: one folder per screen in the new look, mounted where the current
  screen is when its look is `new`. For you: `src/journal/new/for-you/`.

## Looks

A screen that is being moved to the shared design has two looks: `current` (the default, what
ships today) and `new`. `src/journal/look.ts` holds the choice per screen:

- saved in localStorage as `matron-look.<screen>` (`current` or `new`);
- `?look.<screen>=new` in the URL overrides it for one page load, for reviews and screenshots;
- the screen's root carries `data-look="current|new"`, and every new-look style is scoped under
  `[data-look="new"]`. A test fails if a `--matron-*` token is used outside that scope, so the
  current look cannot change by accident.

## Ratchet

New styles use tokens, not literal colours or spacing. `pnpm ratchet` counts hard-coded colours
(hex, `rgb()`, `hsl()`) and non-zero margin, padding, gap and inset lengths per file and
compares them with `scripts/design/ratchet-baseline.json`. A count that rises fails. A count
that falls also fails until `pnpm ratchet:update` records it, so the baseline only goes down.
A new file starts at zero.
