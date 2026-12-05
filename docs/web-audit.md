# Web audit — native core flows vs the web app

Date: 2026-12-05. Web main `9cb6a0af` (M1 + M2). Native main `8f0b3200`
(U1 merged). Grounded in the web repo itself and the plan; native flows
are the ones the plan names and the native app ships. This audit picks the
next slice; it is not a redesign.

## What the web app has

| Area | Web status |
| --- | --- |
| Sign-in / session | Done (M1): sign-in, refresh, account view, forgot password, sign-out. Tokens in-memory only (D-W3 interim). |
| Signed-in home | Done (M2): Moliboo card, installed modules (read-only list), public catalogue (read-only), account view. Each section loads and fails on its own. |
| Open a module | **Missing.** Installed modules are a dead list — no action on tap, no runtime, no frontend URL. |
| Install a module | Missing (read-only by design until the runtime lands). |
| Feeds / composer / profile | Missing (M4). |
| Games (Gubic) | Missing (M5). Catalogue is empty in production; no game has ever reached a user. |
| Moliboo interaction | Data only (M2 card). No chat, no naming, no care (M6). |
| Registration | Missing ("arrives with a later milestone"). |
| Settings, chat, search, Creator Studio | Missing. |

## The gap that matters most

The home shows a user their installed modules and then stops. Every module
row is a dead end, and the flagship (Vault Notes) cannot be opened at all.
That is the M3 gap, and it blocks every other module-dependent flow: until
a module can run in the browser, the web shell is a signed-in brochure.

Feeds (M4) are the next user-visible surface after modules work, but
building feeds first would leave the same dead end in place — a feed
without modules to open is a second brochure. So the order stands: M3,
then M4.

## Next slice (this PR)

**M3a — module runtime foundation:** the spec (`docs/module-runtime.md`),
the typed bridge + host + module client (`packages/module-runtime`), and
12 `node:test` cases. Mounting the host in the app and the first rendered
module (Vault Notes read path) are M3b, which first verifies how the shell
resolves a module's frontend URL from the registry/install data (open item
in the spec, §8). Nothing in this slice invents a module URL, a rating, or
any product state.

## What this slice deliberately does not do

- No install action, no registration, no feeds, no games, no Moliboo chat.
- No change to the sign-in flow or the session storage decision (D-W3).
- No deployment and no hosting decision (D-W2 platform still open).
