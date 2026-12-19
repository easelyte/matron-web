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

## Type roles

Every new-look screen and sheet sets its text in a few roles, one size each. Emphasis inside a
role is weight, never size, and nothing is bigger than its neighbours without being the title.

Three kinds of surface:

- **primary**: a reading surface, such as a root tab's list or a chat;
- **secondary**: a screen opened from one, such as an item, a project or Settings;
- **sheet**.

On a phone, secondary screens and sheets are dense. They use a 13px body, and the header title is the only text above it: 15px
semibold. A content title inside, such as a request's own title, is body semibold.

| Role      | Phone primary                                          | Phone secondary, sheet                | Desktop                                      | Used for                                                      |
| --------- | ------------------------------------------------------ | ------------------------------------- | -------------------------------------------- | ------------------------------------------------------------- |
| Title     | 28 `root-title` (root tab), 20 `page`, 16 `bar` (chat) | 15 `row-title`, semibold, header only | 20 `page` (page), 15 (bar), 16 `bar` (sheet) | one per surface                                               |
| Row title | 15 `row-title`, semibold                               | (none)                                | 15 `row-title`, semibold (not in sheets)     | list row titles                                               |
| Reading   | 15 `row-title`                                         | (none)                                | (none)                                       | chat messages                                                 |
| Body      | 13 `body`                                              | 13 `body`                             | 13 `body`                                    | running text, emphasised lines, fields, buttons, links, chips |
| Caption   | 12 `meta`                                              | 12 `meta`                             | 12 `meta`                                    | secondary lines, notes, field and box labels                  |
| Label     | 11 `label`                                             | 11 `label`                            | 11 `label`                                   | small-caps section labels, timestamps, counts                 |

**Named exception: the mission and project briefs.** The mission page's brief layout (staged
behind `look.mission=next`) and, later, the project page's use five roles on phone and desktop
alike, line height 1.4 for each: title 16 `bar` semibold; lead 15 `row-title` medium (where it
stands, and nothing else); section heading 15 `row-title` semibold; body 13; meta 12. No 11. The
15 lead and headings on a phone are the exception to the dense secondary rule above: at 13 the
page would lose its one big line. `design:type-roles` checks them as the `brief` kind, and
`design:mission-page` checks each role and the gaps against the prototype.

Tokens are `--matron-type-<name>`. Fields are body size where focus cannot zoom. iOS zooms into a
field under 16px when it takes focus (see `src/journal/controls.pcss`). `src/journal/ios-field-zoom.ts`
marks the page `data-field-zoom="safe"` in two cases:

- off iOS;
- on iOS, in Safari and the installed app, after adding `maximum-scale=1` to the viewport. Safari
  still lets the user pinch-zoom, and Android never gets the limit.

A field that opts in under that attribute is 13 `body`; the secret entry sheet does today.
Everywhere else a phone field stays 16 `bar`, in regular weight and the body colour, with a
placeholder in the caption colour. Text drawn as part
of a fixed shape (avatar initials, badges, gauge numbers) and code are not text roles.

`pnpm design:type-roles` opens the main screens and sheets at 390 and 1440. It reports every size
outside the surface's roles, and every surface with more than one title size. It is report-only
while screens move to the rule; surfaces already moved are enforced.
