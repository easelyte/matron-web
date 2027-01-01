# Design harness

Renders matron-web screens from the design repo's fixtures and checks them against the design
repo's frames and tokens. Nothing here ships.

The design commit is pinned in `design.lock` (one full commit sha). The scripts fetch that commit
of the design repo into `.design/` (or use `MATRON_DESIGN_DIR` when set).

```sh
pnpm build:design          # the harness page: fixtures/design, built like the app
pnpm design:shoot          # .design-out/current/for-you/<state>--<platform>--<theme>.png
pnpm design:sheet          # names and sizes match the frames; contact sheets beside the frames
pnpm design:gallery        # one PNG per component state, both themes
pnpm design:fingerprint    # token values read off real components vs the expected tokens
pnpm design:fidelity       # new-look measurements vs frames/metrics.json (tools/fidelity)
pnpm design:for-you --strict # For you row type and spacing at 1440, 1000 and 390
pnpm design:foryou-actions --strict # Action pill geometry, plain previews and ellipsis at 390, 700 and 1280
pnpm design:shell          # the new app frame at each width step: .design-out/shell/
pnpm design:phone          # the new frame's screens at iPhone sizes: overflow, taps, insets, dark
pnpm design:phone-scroll --webkit # installed phone root and vertical scroll ranges at 390 and 375
pnpm design:ios-tap        # WebKit + iPhone touch profile; install WebKit with Playwright first
pnpm design:usage-tap      # standalone phone Usage entry points, including a streaming conversation
pnpm design:header-sharp   # installed phone headers, including native status-edge selection across sheets and portals
pnpm design:composer-width # the message bar = its chat column less the prototype's gutters, six widths, five views
pnpm design:timeline-type   # history pill, attachment and Settings field typography, both themes at 390 and 1440
pnpm design:chat-lane --strict # full-width lane, prose measure and narrow-layout regression
pnpm design:harmony        # a screen modelled on another has its type, spacing and controls
pnpm design:rail           # the new frame's rail vs the prototype's numbers; --strict fails on any
pnpm design:icons         # every mapped icon on the new look's screens vs the prototype's drawing (needs build:design, the design checkout and --proto <proposal.html>)
pnpm design:pwa            # after pnpm build: installable manifest, no API or journal caching
pnpm design:type-roles     # text sizes per screen and sheet vs the type roles, phone and desktop (report-only)
pnpm design:settings-sizes # every Settings group: one size per kind of control, one for explaining text, one edge
pnpm design:chat-list-window # a long chat list draws only the rows near the screen, with no gap while it scrolls
pnpm design:self-test      # every check must fail on a value made wrong on purpose
```

- **Harmony.** `design:harmony` opens a screen and the screen it is modelled on, finds the same
  piece in both and compares what the browser computed: text size, line height, weight, family,
  letter spacing, colour, padding, gap, radius, control height and the space above, at 390 and
  1440, for web and for iPhone with touch. Any difference fails unless the table gives a reason for
  that piece and property; so does a reason nothing needs any more, and a selector that finds
  nothing. A reason can also carry the one value allowed here. A new pair is a name, two harness
  addresses and a list of pieces in `scripts/design/harmony.mjs`. `--only <pair>` runs one pair,
  `--show` prints every value.

- **Header sharpness.** The WebKit iPhone profiles exercise both phone sizes and themes with
  the installed safe-area insets, plus zero top inset for item detail routes. The status-edge
  check probes the top-centre hit even through pointer-transparent layers, so a mounted but
  covered colour sample fails. Use `--only name,name` to focus on surfaces and `--zero-top`
  to use browser-owned status chrome for the entire selected matrix. The harness checks the
  CSS/DOM prerequisite, not the native iOS compositor itself.

- **iOS taps.** `design:ios-tap` uses Playwright WebKit's iPhone 13 device profile and
  touch taps (not mouse clicks). It checks navigation and opening actions on the new-look
  fixtures. Rail pins and the side-by-side file preview also get a wide touch viewport,
  because they are not shown at phone width. This is a regression check, not a substitute
  for a physical iPhone: Playwright's desktop-host WebKit is not the iOS Safari binary.

- **Shoot.** One page per frame of the pinned design commit: the fixture's items mapped onto
  the app's tracker items, the clock frozen at the fixture's time, UTC and en-US, reduced
  motion, no transitions or caret, bundled Inter, no network beyond the local server. The
  driver reaches each state the way a user would (tab, search, right-click). iPhone frames are
  shot at 390 wide (the phone browser), web at 1280; `--platforms iphone,mac,web` adds the
  Mac frames. `--look new` opens the page with the app's own `?look.for-you=new` switch; the
  new look shows the selected item beside the list on Mac and web widths, as the frames do. Each shot is checked against
  the fixture's expected rows (reported; `MATRON_DESIGN_STRICT_ROWS=1` makes it fatal).
- **App frame.** `design:shell` opens the harness with the frame's own switch
  (`?look.shell=new`) and the new For you, and shoots three pages (For you with nothing open,
  the Chats list, one opened item) at 1280, 850, 778, 777, 700, 600, 599 and 390 wide,
  800 tall, in light and dark. At 600px and up, every rail label shows in the 82px column.
  Below 778px, an opened item takes the For you list's place. Below 600px, list pages use
  the phone tab bar, and an opened item uses its own Back button.
  At every width the Chats list column shows on the Chats screen only, never beside For you or
  an opened item. No
  shot may overflow the window's width, raise a page error or send a request past the local
  server (beyond the notification-settings reads every signed-in page makes). With 8 pinned
  chats, 1280x830 shows 4 pins and "+4" (no count cap), 1280x460 fewer, labels kept; a sweep from 400 to
  1000 tall, 50 at a time (each step waits until the pin count reads the same three frames
  running), fails if a taller window shows fewer pins. The harness params it
  uses: `view=list` (For you, nothing open), `view=chats` (the Chats list), `pins=N` (N journal
  pins on the fixture's conversations). Writes `manifest.json` with every shot's measured
  facts; exits non-zero on a failed check.
- **Rail.** `design:rail` measures the new frame's rail on the Chats screen at 1440 (light and
  dark), 900, 778, 700 and 390 wide, 900 tall, against `design/rail-reference.json`: the rail's
  width, colour and edge; the Coordinator's and the pins' tiles, circles, labels and badges (tone,
  centre, size, colours); the open pin's ring and the running ring (with motion reduced, and
  turning, held at its start); the hairlines around the pins; the destinations' tiles, shapes,
  glyph size and stroke, labels and badge; Search and Settings at the foot; the hover and active
  colours; and each glyph's drawing, hashed. The 778px and 700px cases use the 900px
  reference. The short-window check verifies that Settings stays reachable at 700x600
  and 700x440. Lengths are relative to the part they belong to, so
  the fixture need not hold the prototype's pins. `--proto <file> --write` rewrites the reference
  from the prototype page and saves both rails side by side under `.design-out/rail/`; `--strict`
  exits non-zero on any measure off by more than 1px (font sizes, weights, strokes and counts
  exactly; colours within 3 per channel). The browser-tab and installed geometry matrix at
  1440 and 900, in both themes and with/without pins, also checks the Coordinator avatar
  centre relative to the list header and label pitches (including the first destination).
  The pin separator pitches are compared separately; the flexible footer spacer is measured
  but not treated as a regular step. The native Mac frame is recorded for comparison, not
  used as the installed web app reference.
- **Phone.** `design:phone` opens the new frame's screens (For you and an item, More, Settings
  and a group, Ops, Search, Memories, a memory and the new-memory form, Chats, a chat and the New
  Chat sheet, the full viewer a file chip opens, the mission page, Projects (list, week, a
  project) and Boxes on Ops (fleet, history, a box)) at 390x844 and 430x932, light and dark, with an iPhone's
  safe-area insets emulated, and fails on: the page or an element past the window's right edge; an
  interactive element whose hit area (probed with elementFromPoint, so padding and pseudo-elements
  count) is under 44 either way; the tab bar or search circle outside its expected bottom offset
  (the bottom inset minus 12px, with a 6px minimum); a header or fixed footer in an inset band;
  a band in another colour than the page; text cut where the prototype shows it whole; a field
  whose text is under 16 (iOS zooms in on focus). On dark pages it also fails on a colour that
  does not follow the theme: every theme colour the page declares is resolved dark and light, and
  an element fails whose fill, text, border or SVG paint is a light-only value, whose fill is pale
  and neutral without being a new-look token, whose text or SVG paint in the new look is no dark
  token, or whose text is under 3:1 against what is behind it. Text the prototype ellipsizes,
  small targets and colours kept on purpose are listed in the script with their reasons. The
  harness params it adds: `memories=demo`, `search=demo` and `ops=<mode>` (made-up data,
  `fixtures/design/screens-demo.ts` and `fixtures/ops.ts`).
  `--shots <dir>` saves a PNG of every page.
- **Phone scroll.** `design:phone-scroll` audits all phone states above in installed mode at
  390x844 and 375x812. It measures the document, app shell and every scrolling container,
  failing if a vertical surface has horizontal overflow or lacks the horizontal overscroll
  guard. A separate chat with long words, URLs, code and a table verifies that wide content
  still scrolls inside its own container. Intentional horizontal strips and viewers are
  explicitly exempted. `--webkit` uses mobile WebKit with simulated insets, `--measure` prints
  every measured width, and `--only name,name` selects a subset.
- **Gallery.** `/?gallery=1` shows one entry per component in the design repo's
  `components/components.md`, each in its states, with `data-component` and `data-state`
  attributes for the probes. `&look=new` shows the new-look primitives' own entries
  (`src/journal/new/primitives/gallery.tsx`) plus the For you rows; overlay states (sheet,
  menu, toast) open alone at `&overlay=<entry>/<state>`. `design:gallery` shoots every state.
- **Fingerprint.** Each probe names a token role and where the gallery shows it. For the new
  look, readings must equal the design repo's generated CSS, and every `--matron-*` custom
  property the page defines must equal the generated value. For the current look, readings
  must equal `tokens.json`'s `current.web` values where filled in, else the committed
  baseline `design/fingerprint-current.json`; `pnpm design:fingerprint --update` rewrites it
  when a change to the current look is intended. Every run writes all readings to
  `.design-out/<look>/fingerprint.json`.
- **Fidelity.** `design:fidelity` measures the new look on the real page in each fixture state
  (lengths from layout boxes, colours resolved to token roles through the page's own
  `--matron-*` values) and runs the design repo's `tools/fidelity/compare.py` on the result,
  per platform and theme. It reports; `--strict` makes an off measure fail.
- **Contact sheet.** `design:sheet` runs the design repo's own `tools/contact-sheet` on the
  shots, one HTML sheet per platform, each shot beside its frame.

CI runs all of it on GitHub-hosted runners (`.github/workflows/design.yml`), shoots twice to
prove the pixels are deterministic (`same-pixels.mjs`: a channel may move by at most 2, for
Chromium's corner anti-aliasing), and uploads `.design-out/` as an artifact.

- **PWA.** Runs on the production build (`webapp/`) in full Chromium with a real profile (the
  headless shell and incognito contexts never report an app as installable). It reads the
  manifest the way Chrome does (`Page.getAppManifest`, `Page.getInstallabilityErrors`) and
  checks what other platforms need on top: a name, a standalone display, a `start_url` inside the
  scope, an `id`, theme and background colours, 192 and 512 PNG icons and a maskable one. It then
  puts the service worker in control (the app's own, or `sw.js` registered by the check when the
  app registers it later) and fetches same-origin journal, API and config URLs plus a journal on
  another origin twice each: every answer must be new. Last, no Cache Storage entry may be one of
  those URLs. `--require-worker` fails when the app registers no worker on load.
