# AUDIT 2 (separate run, fresh eyes, 2026-12-15 UTC)

A separate run on a second machine, starting from a clean `npm ci`. I did not build this code. I followed the README
alone, clicked every page as an outsider at 1440 and 390, probed every `/api/*` route with curl, re-ran the contracts and
tests, installed the npm tarball into an empty folder and ran every command, and scanned the whole git history.
`ecc:security-reviewer` is not installed on this machine. A general-purpose agent with the same brief stood in for it:
read-only, hostile, contracts + backend + CLI. Its findings are marked **A-**. My own findings are marked **F**.

The site was redesigned (v3 home, `/app` dashboard) after AUDIT 1. Most of the new findings come from that redesign.

## Summary

| Severity | Found | Fixed | Accepted / open |
| --- | --- | --- | --- |
| CRITICAL | 0 | 0 | 0 |
| HIGH | 3 | 3 | 0 new (AUDIT-1 S-H2 still open, blocks any on-chain deploy) |
| MEDIUM | 3 | 2 | 1 (A-1, local-only) |
| LOW | 8 | 7 | 1 (A-3, documented) |

## HIGH

| ID | Finding | Fix | Evidence |
| --- | --- | --- | --- |
| F1 | **Every page except home was broken.** The v3 nav star `<svg>` got its size only in `home-v3.css`. On `/bonds`, `/docs`, `/verify`, `/status`, `/manifesto`, `/admin` and 404 it rendered about 1440 px wide over the page and intercepted clicks: `e2e.mjs` could not press "Log in" on `/admin`. The same pages also showed the admin config form while logged out, because `.post-like { display: grid }` overrode `[hidden]`. | `site.css`: `.wordmark svg` 16 px, and a global `[hidden] { display: none !important }`. | Screenshot before/after (`shots/admin-1440.png`). `e2e.mjs` 32/32. `shots.mjs` 18/18. |
| F3 | **The launch gate lost the CA, Copy button and buy link.** After the v3 home, `web-launched/` had no `[data-ca]`, `[data-copy-ca]` or `[data-buy]` anywhere. Flipping Launched would have shown the ticker but no contract address and no way to buy. | A launched-only CA line in the hero: `$ARRHON`, CA, Copy, "Buy on Pons". It is built only into `web-launched/` (the pre-launch ticker guard still passes). | Before: `e2e-admin.mjs` 4/5 (timeout on `[data-ca]`). After: **10/10**, with a new check that Copy puts the exact CA on the clipboard. |
| F5 | **The fork dies a few minutes after boot.** The public Robinhood Chain RPC is not an archive node. Once it stops serving the fork block's state, every write that touches an uncached slot fails with `historical state ... is not available`. That includes the EIP-2935 history contract that every new block touches. The demo's Post returned 422 with an RPC error, and Move returned a bare 500. On the VPS (systemd, long-running) the public demo would stop working soon after each restart. | `serve.mjs`: on that error class (`STALE_FORK` in `server/fork.mjs`) the server answers 503 with a plain message and re-forks at the latest block, single-flight: `anvil_reset` through the read-only proxy, redeploy, re-seed, caches dropped. `explainError` no longer turns this error into a fake contract revert. README documents it. | Reproduced live: CLI `post` gave 422 `Reverted(failed to get storage for 0x0000F908...2935 ... historical state ... not available)`, then `move` gave 500. After the fix, live: the fork booted at 04:28 UTC. CLI posts at 04:34, 04:36, 04:37 and 04:39 worked. At 04:40:34 the next post got 503 "re-forking", the fork was redeployed at block 138408427 within 7 s and re-seeded at 04:41:45. `e2e.mjs` then passed 32/32 on the new fork (200.93M MCAT burned). |

## MEDIUM

| ID | Finding | Status |
| --- | --- | --- |
| F2 | Dead anchors. The footer's "Post a bond" pointed to `/#post` and "Token" to `/#token`, and `/bonds` also linked to `/#post`. The v3 home has neither id. | **Fixed**: `/app#post` and `/#benefits`. `e2e.mjs` now checks that every in-page anchor on every page points at an element that exists (15 anchors). |
| F4 | Contrast. The `/docs` "Honest limits" body text was `#5f5c57` on `#0d0d0d`, about 2.9:1 (WCAG AA needs 4.5:1). | **Fixed**: `#9c9a95` on ink, about 7:1. |
| A-1 | The anvil fork on `127.0.0.1:5501` has no Host or Origin check. I confirmed it live: `anvil_nodeInfo` answers with `Host: evil.example`. A local process, or a web page using DNS rebinding, can call `anvil_setCode`, `anvil_setStorageAt` or `anvil_reset` and fake the demo state. | **Accepted, documented** (README "Honest limits"). The fork holds no keys, forks through the read-only proxy, and cannot reach the live chain with a write. On the VPS it binds to 127.0.0.1 and no browser runs there. BRIEF.md fixes port 5501 for anvil. The fix, if the fork is ever reachable from a browser that matters, is a Host- and Origin-checking forwarder like `server/proxy.mjs`. |

## LOW

| ID | Finding | Status |
| --- | --- | --- |
| A-2 | PonsBurner: `Burned.ethIn` reported the full `msg.value` even when a curve buy refunded part of it without graduating. The NatSpec also said the burner "holds no funds", which is not true for donated or refunded ETH (there is no sweep, by design). | **Fixed**: `ethIn` is the ETH actually spent, and the NatSpec states what stays in the burner. forge **29/29** (incl. a live coin). |
| A-3 | A dust pledge (for example 1 wei of tokens) makes a "holding" bond that never becomes slashable. | **Open, documented here.** The board shows the pledge next to the dev's balance, so it is visible. A minimum pledge share is a design decision for before deploy. |
| A-4 | The CLI help said writes "only ever go to the local fork". The CLI cannot check that: it POSTs to whatever `--api` says. | **Fixed (wording)**: the help now says the CLI holds no keys and cannot sign, that writes go to the server's fork, and to point `--api` only at a server you run or trust. Test updated. |
| A-5 | `GET /api/bonds` had no limit and makes about 5 fork calls per bond. | **Fixed**: single-flight read with a 2 s cache, dropped after any bond write. Limits behind a reverse proxy (socket IP) are unchanged and remain noted from AUDIT 1. |
| A-6 | Admin login used `scryptSync`, about 50 ms of blocked event loop per guess. | **Fixed**: async `scrypt`. The attempt is counted before the slow check, so parallel guesses share the limit (new test: 20 parallel guesses give 8×401 and 12×429). The attempts map is pruned (this also closes an AUDIT-1 open LOW). |
| F6 | `e2e.mjs` was stale after the redesign: it looked for the post form on `/`. | **Fixed**: the form is on `/app#post`. The script also covers `/admin`, the 404 page and anchors now. **32/32.** |
| F7 | `scripts/forge-test.mjs` read only the first page of Pons launches, so the live-coin fork test was usually skipped (28 + 1 skipped). | **Fixed**: it pages up to 6 times. **29/29**, live coin STOA `0xef76…d19d` (`docs/forge-test.txt`). |
| F8 | esbuild 0.24.2 had a moderate advisory (GHSA-67mh-4wv8-2f99). It affects esbuild's dev server, which we never run, but `npm audit` was not clean. | **Fixed**: esbuild ^0.25.12, `npm audit`: 0 vulnerabilities. The build output is unchanged in behaviour. |
| F9 | `npm ci` in `cli/` fails: there are no dependencies and no lockfile. | **By design, now documented** in the README. Root `npm test` runs the CLI tests. |
| F10 | v3 home footer used middle-dot separators (slop-lint 95 on `index.html`). | **Fixed**: plain sentences. slop-lint **100 on all 9 pages**. |
| F11 | `secret-scan.mjs --history` printed `fatal: path ... does not exist` for files removed in later commits. This was noise only: the scan was complete. | **Fixed**: stderr ignored. |

## Checked and sound (with evidence)

- **Clean start from the README**:
  - `npm ci` and `npm run build` pass.
  - `npm test` **22/22**.
  - `forge test` passes, and `npm run test:forge` gives **29/29**.
  - `npm start` boots the proxy, anvil, deploy and seed in about 10 s, and `/api/status` shows 5/5 sources OK.
- **Click-through** (Playwright, Chromium):
  - `e2e.mjs` **32/32**:
    - the demo: post, slash refused, move, then slash burns to 0xdEaD;
    - the post form, and a bad CA rejected;
    - the board's Check now;
    - `/status`, `/verify` and the admin wrong password;
    - 7 internal links and 15 anchors;
    - 0 console errors.
  - `e2e-admin.mjs` **10/10**: login, CA, Launched on, ticker + CA + buy link + Copy, Launched off, logout.
  - `shots.mjs`: 9 pages × 2 widths, 0 console errors, 0 failed requests, no horizontal scroll. Wide tables scroll inside `.scroller`.
  - I looked at every screenshot by eye after the fixes.
- **API (curl)**:
  - bad JSON, arrays, a bad CA, and negative or 1e400 ETH return 400;
  - a cross-origin write returns 403, and a non-JSON content type 415;
  - a 2 MB body returns 413, and bad ids 404;
  - an unknown Host returns 421;
  - `../`, `%2e%2e` and `%5c` traversal return the 404 page;
  - admin config without a session returns 401;
  - writes are rate-limited (429 after 30 per 10 min), and so is login (429 after 8);
  - `/api/status` shows host names only, with no keys or full URLs.
- **Read-only proxy**: `eth_sendRawTransaction` is refused on its own, inside a batch, and in upper case. The agent also checked nested batches, duplicate keys and Origin.
- **Fork-only sends**: `FORK_RPC` must be loopback, and every send goes through `assertFork` (anvil + chain 4663). The CLI has no keys.
- **npm package**:
  - `npm pack` gives 7 files, 8.7 kB.
  - Installed from the tarball into an empty folder, every command worked:
    - `--version`, `-v`, `--help` and `help`;
    - `bonds`, `bonds --json`, and `research --sample 20` (live, read-only);
    - `check` without `--fork` (refused, exit 1) and with a bad id;
    - `post`, `move`, then `slash` on the fork, which burned 79.1M CPST;
    - `release` before the date (NotHolding, nothing sent);
    - an unknown command (exit 1) and an unreachable `--api`.
- **Git**:
  - `secret-scan.mjs --history` is clean (176 files across all history).
  - No `.env`, password, config or kit file has ever been tracked.
  - The only author is `arrhonxyz <arrhonxyz@users.noreply.github.com>`.
  - `.gitignore` covers `.env*`, `ADMIN-PASSWORD*.txt`, `data/`, `kit/` and the briefs.
  - The CI YAML parses (jobs `node` and `forge`).
  - Every asset the pages reference is tracked.
- **Copy**:
  - no WIB, Indonesia, NFA, "not affiliated", insurance, dev-buy or tax talk;
  - "not a guarantee" appears only as an honest limit;
  - every number is live (block, research with sample and UTC time), comes from the fork (labelled "Local fork demo"), or is a parameter or gas figure from `docs/gas.txt`.

## Not done in this run

- Lighthouse was not re-run. The v3 home is new since AUDIT 1's numbers, so those numbers no longer describe it.
- Nothing was deployed, pushed, published or sent to a live chain.
- The working tree on this laptop is missing `logos/` (and had no `shots/`). Those deletions came with the copy and were **not** committed.
