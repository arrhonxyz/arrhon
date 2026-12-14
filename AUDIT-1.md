# AUDIT 1 (build run, 2026-12-14 UTC)

Two reviewer agents read the repository independently (`ecc:code-reviewer`, `ecc:security-reviewer`; read-only, no
network). Then I clicked through every page as an outsider with Playwright. CRITICAL and HIGH findings were fixed except
one, which needs a design change and is documented as open. Each fix below has a test or a live check as evidence.

## Summary

| Severity | Found | Fixed | Open |
| --- | --- | --- | --- |
| CRITICAL | 0 | 0 | 0 |
| HIGH | 4 | 3 | 1 (S-H2, blocks any on-chain deploy) |
| MEDIUM | 12 | 9 | 3 |
| LOW | 22 | 12 | 10 (noted, harmless on a local fork demo) |

## HIGH

| ID | Finding | Fix | Evidence |
| --- | --- | --- | --- |
| S-H1 | Dust ETH donated to `PonsBurner` sent a curve-stage slash into a pool that does not exist yet, so a dev could make its own bond unslashable for 1 wei. | `buyAndBurn` spends only `msg.value` (`held` = balance before the call) and takes the pool leg after a curve buy only if the curve really graduated. | New fork test `test_slash_dustInBurnerCannotBlockCurveSlash`: **fails on the old burner** (`0x486aa307`, pool not initialized), passes now. forge 29/29. |
| S-H2 | Atomic self-sandwich: `slash`/`buyback` take a caller-chosen `minBurned`. A dev who broke the pledge could buy, `slash(id, 0)` and sell in one transaction and win back part of the bond. The same applies to the Reserve buyback. | **Open.** A correct fix needs a price reference from an earlier block (an arm step that records a quote, or a TWAP), which needs Pons curve and v4 quoting tested on a fork. I did not want to ship a half-built version overnight. | Stated on /docs ("The slash can be sandwiched"), README "Honest limits" and LARP-AUDIT #8. **Must be fixed before any deployment on Robinhood Chain.** Everything today runs on a local fork only. |
| C-H1 | When `anvil` was missing, `spawn` emitted an unhandled `error` event and crashed the whole server. A crashed anvil was only noticed after 120 s. | `error` listener sets fork status to `error` with an install hint. The boot loop aborts at once on a spawn error or anvil exit. | Server keeps serving the site with `/status` showing the fork as down (code path in `server/fork.mjs`). |
| C-H2 | Launch flip served a stale bundle. `web/` and `web-launched/` used the same `?v=` URL with a 7-day cache, so returning visitors kept `__LAUNCHED__=false` and never saw the CA. | The launched build gets its own version suffix (`-l`). The build also writes to `<dir>.next` and swaps it in, so a running server never serves a half-built site. | `scripts/e2e-admin.mjs` 9/9: log in, set CA, flip Launched, ticker + CA + buy link shown, flip back, ticker hidden. |

## MEDIUM (fixed)

- **S-M1** `post` did not check that the coin can be burned (a non-ETH pair made a bond unslashable). It now reverts with `NoBurnRoute`. Unit test updated.
- **S-M4** `/api/status` returned the full RPC URL and raw upstream errors (an RPC key would leak). It now returns host names only, and URLs inside errors are reduced to the host and truncated.
- **S-M5** DNS rebinding. The server now answers only for `127.0.0.1:PORT` and `localhost:PORT` (plus `ALLOWED_HOSTS`); anything else gets 421. Live check: `Host: evil.example` gets 421.
- **S-M6** Browser access to the fork and the proxy. The proxy refuses any request with an `Origin` header (403, unit test plus live check). anvil runs with `--allow-origin http://127.0.0.1:5500`.
- **C-M3** Proxy status stayed "down" after one upstream error. `lastError` is now cleared on success.
- **C-M4** An aborted request body could crash the proxy. The body read is now guarded, and a process-level `unhandledRejection` logger was added.
- **C-M5** `/api/demo-coins` had no single-flight and no negative cache (Pons/RPC amplification). It now shares one in-flight promise, caches good results for 10 min and empty or failed ones for 1 min.
- **C-M7** The home board never retried while the fork booted, and the `/bonds` contracts panel needed a second request. The board now retries every 8 s on 503, and the contracts panel takes the board's own result.
- **C-M8** The demo's burnt and done states were cleared in the same tick they were set. The reset moved to the next Post.

## MEDIUM (open)

- **S-M2** Slash dodging: a dev can move tokens back before a pending slash, or hold through other wallets. This is a design limit and is stated in the docs ("One wallet only").
- **S-M3** The Reserve's one-time token setter chooses the buyback token. It is labelled Planned. A constructor-set or timelocked token is needed before deploy.
- **C-M6** `listBonds` reads bonds one by one, and totals are only correct for the latest 200. This is fine at demo scale and is noted for AUDIT 2.

## LOW (fixed)

- `unlockAt` is range-checked (a negative value or one above 2^40 returns 400, not 500).
- A malformed path returns 400.
- Read-stream errors no longer crash the server.
- The CLI read-only RPC client uses an allowlist, not a denylist (unit test covers `eth_signTypedData_v4`, `anvil_*`, `debug_*`, `wallet_*`).
- A malformed `SESSION_SECRET` falls back to a random 32-byte key (unit test).
- Research `null` values are no longer rendered as text.
- The reduced-motion still frame is redrawn after resize.
- A slash from the board now triggers the shackle animation.
- Admin inputs are cleared on logout.
- The demo keeps retrying (with backoff) while the fork boots instead of giving up after 2 min.
- `build-web` builds into a temp dir and swaps (no 404s during a build).

Also fixed during the click-through (my own findings):
- `requestIdleCallback` passed an `IdleDeadline` into `lazyHero(force)`, so WebGL mounted on mobile.
- The slash event scrolled the page back up to the hero.
- On mobile, the mountains covered the POST A BOND heading.
- On mobile `/bonds`, CLS was 0.224 (it is now 0.015).
- Two contrast failures on dark and stone bands (a11y is now 100 on mobile home and bonds).

## LOW (open, accepted for a local demo)

- Retries on fork sends could in theory replay a send.
- `postBond` and `moveBag` can return a misleading error or a 500 on odd coins (a null curve).
- CLI argument edge cases (`--fork 0`), the CLI using the client clock for `--days`, and `--api` path prefixes.
- The login-attempts map is unbounded, and login lockout is per socket address.
- The cookie cannot be revoked before 12 h.
- The `Secure` cookie on plain http works in Chromium and Firefox; the admin e2e passed in Chromium. Safari is unverified.
- Rounding of pledges given with more decimals than the coin has.

## Outsider click-through (Playwright, after the fixes)

- `scripts/e2e.mjs` **18/18**:
  - demo post, then slash refused (`StillHolding`), then move the bag (sold on the Pons curve), then slash: 217.59M DRCHM sent to 0xdEaD;
  - POST A BOND form, and a bad CA rejected;
  - board Check now;
  - /status shows 5/5 sources OK;
  - /verify shows forge 29/29;
  - admin rejects a wrong password;
  - every internal link returns 200;
  - 0 console errors.
- `scripts/e2e-admin.mjs` **9/9**: admin login, launch gate on and off, logout.
- `scripts/shots.mjs`: 9 pages at 1440 and 390, with 0 console errors, 0 failed requests and no horizontal scroll.
- Every number on the site is either real (live block, Pons research with sample size and UTC time, forge output) or comes off the fork and is labelled "Local fork demo". See LARP-AUDIT.md.
