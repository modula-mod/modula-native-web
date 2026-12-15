# Web QA, speed and accessibility

B15 of the web v4 train, 2026-12-15, on scaffold `988b2d9`. Lowercase modula,
identity not profile, en-GB, no fakes. Nothing here deploys anything, and no
screenshot in this system is API proof.

## Running it

```sh
node scripts/qa/static.mjs            # contrast, RTL, motion, boot, budgets
node scripts/qa/static.mjs --strict   # also fail on the known contrast list
node scripts/qa/static.mjs --json
npm run build:app && node scripts/qa/screenshots.mjs [--quick] [--out dir]
npm test                              # includes tests/v4-qa.test.ts
```

`scripts/qa/lib.mjs` holds the pure maths and is what the tests import, so the
gate and the suite can never disagree. No new dependency: the harness uses the
`playwright-core` already pinned, with `QA_CHROME` or a system Chrome.

CI is not wired to these in this train — the workflow file is frozen for leaf
slices. The integrator can add `node scripts/qa/static.mjs` after
`npm run build:app` in one line; the screenshot harness needs a browser in CI,
which is an integrator decision, not a leaf one.

## What is gated, what is only reported, and why

Gated (exit 1): a **new** contrast failure, a known one worsening below its
measured floor in `KNOWN_CONTRAST_FAILURES` (beyond 2-decimal rounding — a
listed pair can never regress toward 1:1 unnoticed), system-dark tokens
drifting from the dark theme, a blown bundle budget, an initial load the
gate cannot measure (`index.html` referencing no, missing, JS-only or
CSS-only `_app/immutable` assets never passes on 0 bytes), a webfont
appearing, and in the
screenshot harness horizontal overflow, console or page errors, a target
under 44x44px, an invisible focusable control, an image without `alt`, a
mirrored brand asset, or more than one visible `<h1>`.

Reported, not gated: the known contrast baseline, physical RTL properties,
motion gaps and the boot burst. `shell.css` and `Shell.svelte` have other
owners in this train (B2 shell chrome, B1 integrator), and the filled-accent
shade is a design-contract decision. A gate that fails every slice for another
slice's centring only teaches people to skip it. Everything reported is
printed on every run with a file and line, so it is filed, not hidden. Switch
to `--strict` once the token fix lands.

## Measured on the scaffold (2026-12-15)

| Check | Result | Budget |
|---|---|---|
| Initial JS+CSS (what `index.html` references) | 103,142 gzip bytes, 16 files | 130,000 |
| All CSS | 11,604 gzip | 18,000 |
| Largest lazy chunk | 8,858 gzip (14 lazy chunks) | 45,000 each |
| Total JS+CSS | ~117,000 gzip (build-hash dependent) | — |
| Webfonts | 0 | 0 |
| Contrast | 144 pairs, 8 themes, 30 known failures, 0 new | text 4.5:1, focus 3:1 |
| Body text (`--text-1/2/3` on canvas/surface/elevated) | passes in all 8 themes | 4.5:1 |
| RTL in `shell.css` | 33 directional physical, 5 centring, 32 logical uses | — |
| Motion | 4/8 shell checks (see below) | — |
| Screenshots | 21 scenarios, 0 failures | — |
| Entry boot API requests | 1 (public catalogue, intercepted) | — |

Not measured, and not claimed: LCP/CLS/INP under throttling, a 500-row list,
search keystroke timing, Safari, and any signed-in surface. Those need the
integrated build plus a signed-in fixture, and a number invented on a scaffold
with stubs would be worse than no number. The harness accepts that fixture
(`QA_FIXTURE`, below) so the integrated run is a fixture, not new tooling.
A manual VoiceOver or NVDA pass over shell, picker, search and settings is
**not done**. An automated scan is a floor, not proof.

## Filed to owners (not drive-by fixed here)

1. **Contrast — token owner / design contract.** White on `--accent #369caa`
   is 3.23:1 in every theme: primary buttons, chips and badges fail 4.5:1 for
   normal text. White on `--accent-strong` is 4.65:1. `--accent-strong` as
   text fails on canvas in light 4.37, paper 4.31, dark 3.82, dim 3.36,
   midnight 4.03, forest 3.93, plum 3.98 (OLED surface 4.15; dim surface is
   the worst at 2.88). `--lavender-deep` on `--lavender-stage` is 3.09 in
   light/paper, 4.04–4.43 in dim/dark/plum. `--success` and `--warning` text
   fail in light and paper (4.08–4.39). The full 30-row list with ratios is
   `KNOWN_CONTRAST_FAILURES` in `scripts/qa/lib.mjs`. Recommendation from the
   design map, unchanged: do not silently rebrand `#369CAA` — add per-theme
   semantic `--accent-text` and an accessible filled-action token, keep the
   accent for selection marks and large graphics, and put the exact
   filled-button shade to Andrei. The audit already prefers `--accent-text`
   when it exists, so the fix needs no QA change.
2. **Boot burst — B1 (Shell).** `onMount` fires eight loaders: `loadMe`,
   `loadWaiting`, `loadMoliboo`, `loadActivity`, `loadDiscover`, `loadFeed`,
   `api.appearance`, `api.appPreferences`. The D5 gate is five or fewer API
   requests before Home first content and **zero Discover requests on Home
   boot**. Hub, Moliboo and Settings are still eager imports in Shell;
   Surfaces and IdentityExtra are lazy, and Dispatch lazy-loads its seven
   domains. Initial bundle has about 27 KB gzip of headroom, which fourteen
   slices will eat if heavy views stay eager.
3. **Motion — B2 (`shell.css`).** OS reduced motion and reduced transparency
   are covered, and the account transparency setting is covered. The account
   `data-reduce-motion` setting in `shell.css` still does not stop smooth
   scrolling or the tab bar, and there is no `forced-colors` support in the
   shell. The skeleton half is fixed in this slice, in `SectionState` itself,
   which is why the shell audit still lists it: the audit reads `shell.css`
   only and says so.
4. **RTL — B2 and surface owners.** 33 directional physical properties with
   line numbers from `static.mjs`, including `text-align: left` eight times,
   `margin-left: auto` in composer/post actions, the password field's
   `padding-right`/`right`, and a `border-left` quote rule. Decorative aurora
   and Moliboo motes are in the list too; those can take a
   `/* qa: physical-ok */` comment rather than a logical property. No `<bdi>`
   or `dir="auto"` on names, handles or post text yet outside `SectionState`.
5. **Hidden tab bar focusable, panel `inert`, document title — B2.** The
   screenshot harness now fails on an invisible focusable control and on more
   than one visible `<h1>`, so these become measurable on the integrated
   signed-in run instead of remaining a code-reading opinion.
6. **Media CLS — B4 (`PostRow`).** Authed media has no intrinsic dimensions.
   Reserve aspect ratios from DTO dimensions when present; never autoplay
   video in a list.

## Fixed in this slice

- `SectionState`: the skeleton is announced once (`role="status"`,
  `aria-busy`, a visually hidden label, bars `aria-hidden`) instead of being a
  row of empty spans; the account reduce-motion setting and the OS setting
  both stop the shimmer; forced colours keep a real border; long handles and
  unbroken URLs in an honest error wrap instead of pushing the section
  sideways at 320px; title and message are bidi-isolated; `rows` is clamped.
- `Brand`: `dir="ltr"` so the flower and traced wordmark never flip or swap
  under RTL, intrinsic 297x83 wordmark size so the header does not jump when
  the asset lands, `decoding="async"`, not draggable or selectable, real
  assets kept under forced colours.

## Screenshot matrix and fixtures

Default scenarios: entry, sign-in and forgot-password at 1440x900, 1024x768,
390x844 and 320x700; entry in all eight themes plus OLED and paper on mobile;
RTL desktop and mobile; reduced motion; 200% zoom. The API is intercepted and
never contacted — the public catalogue answers empty, anything else is
recorded as unhandled and answered 404, so a shot cannot contain production
data or quietly claim a route works. `qa-log.json` records route, viewport,
theme, direction, `scrollWidth`/`innerWidth`, console and page errors,
unhandled routes, API request count, small targets, invisible focusables,
`<h1>` list and chrome blur; the output README labels the shots fixture.

A slice that needs signed-in shots supplies `QA_FIXTURE=/path/fixture.mjs`
exporting any of `handle(route, url)`, `setup(page, scenario)` and
`scenarios`. Fixture people and content must be invented, shapes copied from
the deployed handlers, and the shots remain layout proof only. Andrei's eye is
the visual gate.

## Gates for the integrated run

Re-run both CLIs on the integration head, plus a signed-in fixture covering
Home top and scrolled, the liquid picker and Filters, rail expanded and
collapsed, search blank/typing/results/error, settings search and a
deep-linked setting, every new surface's empty/loading/error, long names and
unbroken URLs, RTL and reduced motion on Home and settings. Report the
numbers in the integration PR, name the manual screen-reader pass as done or
not done, and keep the three states separate: merged, deployed (it will not
be), visible to Andrei.
