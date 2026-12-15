# Arrhon: build report (2026-12-14/15 UTC, final state after AUDIT 2)

## What works (verified this run)

| Part | State | Evidence |
| --- | --- | --- |
| Contracts | ArrhonBond, PonsBurner (curve + v4 pool), Reserve. | forge **29/29** incl. fork tests on real Pons coins and one live recent coin (`docs/forge-test.txt`, gas in `docs/gas.txt`) |
| `npm start` | Read-only proxy :5502, then anvil fork :5501, deploy, seed, then site + API :5500. Re-forks at the latest block by itself when the public RPC stops serving the old fork block (AUDIT-2 F5). | boots in ~10 s; `/status` 5/5 sources OK |
| Try it (`/app` + home) | Post as the real deployer (impersonated on the fork), move the bag, slash. | `scripts/e2e.mjs` 32/32 (AUDIT 2): demo slash burned 61.58M CAMO to 0xdEaD on the fork; every link and in-page anchor checked |
| Live research | Share of Pons devs who sold within 1 h / 24 h, median time to first sale. Aggregate only, cached 30 min. | 72.8% of 180 dev wallets (200 launches), shown with sample size and UTC time |
| Bond board `/bonds` | Every bond on the fork. Check now = `eth_call` first, sent only if it would succeed. | e2e "board check now" |
| `/verify` `/status` `/docs` `/manifesto` | Verify and status are live from the API. | e2e + shots |
| Admin + launch gate | Log in once, set CA and buy URL, flip Launched. `web/` never contains the ticker (the build fails if it does). | `scripts/e2e-admin.mjs` 10/10 (incl. the CA Copy button) |
| npm package `arrhon` (`cli/`) | research, bonds, check/post/move/slash/release `--fork`, `--help`, `--version`. Zero deps. | `npm test` 22/22 incl. CLI smoke; AUDIT 2 installed the packed tarball into an empty folder and ran every command (post, move, slash burned 79.1M CPST on the fork) |
| Git | Local repo on `main` with conventional commits. No remote, nothing pushed. | `git log`; `node scripts/secret-scan.mjs --history` clean |
| Audit 1 | Code and security reviewers, fixes, outsider click-through. | AUDIT-1.md |
| Audit 2 | Separate run from a clean `npm ci`: 3 HIGH (broken subpages after the v3 redesign, launch gate without CA/buy, fork dying after minutes) and 2 MEDIUM fixed, 1 MEDIUM accepted (local anvil has no Host check). | AUDIT-2.md |

## Data sources

- **Robinhood Chain RPC** (public, read-only), for the live block, research logs, fork state, and the real-coin forge test. It is reached through `server/proxy.mjs`, which allowlists read methods only.
- **Pons API** `https://ponsfamily.com/api/launches`, read-only. Used for the research sample and for picking demo coins.
- **Local anvil fork** (:5501), where every write happens. Writes use account impersonation of real deployers, on the fork only.

## What is still demo or planned

- **Demo, on the local fork only:**
  - every bond, slash, burn and release;
  - the board;
  - the POST A BOND form.

  All of these are labelled "Local fork demo" on the site. Nothing is deployed on Robinhood Chain.
- **Planned:** the `$ARRHON` token and the reserve buyback, and v2 fee bonds.
- **Accepted MEDIUM (AUDIT-2 A-1):** the local anvil fork has no Host/Origin check; only the local demo state is at stake.
- **Open LOW (AUDIT-2 A-3):** a dust pledge makes a bond that never becomes slashable; set a minimum pledge share before deploy.
- **Open HIGH (AUDIT-1 S-H2):** the caller of `slash` chooses min-out, so a dev could self-sandwich its own slash. A cross-block reference price is required **before any on-chain deployment**.

## Bars (BRIEF.md + BRIEF-V2.md)

| Bar | Result |
| --- | --- |
| npm start works | yes |
| npm test / forge test | 22/22 / 29/29 (live coin included) |
| CLI smoke + npm pack dry-run | yes (output in LOG.md and `docs/npm-pack-dry-run.txt`) |
| git has commits | yes |
| AUDIT-1.md | written |
| shots at 1440 + 390 | `shots/*.png`, 9 pages × 2 widths |
| slop-lint 100 on every page | 9/9 pages at 100 after AUDIT 2 (the v3 home had dropped to 95) |
| No horizontal scroll at 390, 0 console errors | yes (`shots/report.json`) |
| Lighthouse desktop >= 90, mobile >= 85, TBT < 200 ms at 4x CPU | AUDIT 1: home 100 / 93, app 100 / 97, bonds 100 / 98 (`docs/lighthouse/summary.txt`). **Not re-measured** after the v3 home (WebGL head + sphere video); re-run before launch |
| Side-by-side vs nulith | `shots/vs-nulith/` (local only, third-party images) with an honest note |
| wow >= 10/14 | Not scored on that scale. The owner's RUBRIC.md scores 10 criteria out of 10 (see below). |

### Self-score on RUBRIC.md (hero section, kept low where unsure)

Each criterion is scored desktop / phone.

| Criterion | Score | Why |
| --- | --- | --- |
| Subject | 8 / 7.5 | Lit marble shackle with an ember seam, about 43% of the width. Not a statue collage. |
| Composition | 8 / 8 | |
| Typography | 8.5 / 8.5 | Didone at ~100 px with one italic word, plus tracked labels. |
| Colour | 9 / 9 | Ember only at the seam and on the slash state. |
| Hierarchy | 8.5 / 8 | |
| Data | 9 / 9 | Live block plus the research number with sample size and UTC time. |
| Detail | 7.5 / 7.5 | |
| Motion | 7 (low, judged from stills) / 6 | Pointer sway and snap-open on slash; no scroll-driven meaning. |
| System | 8 / 8 | |
| Slop | 8 / 8 | Faceted SVG mountains, many tracked labels. |
| **Mean** | **~8.2 / ~8.0** | Below the 9.0 pass. |

The weakest criterion is motion. The next fixes are:
- scroll-driven turns of the shackle;
- a photographic marble collage once image generation is available (prompts are in ART.md).

## Owner commands (NOT executed)

AUDIT 2 ran on a copy on the worker laptop and committed its fixes there. That copy was missing `logos/` (and `shots/`
until AUDIT 2 regenerated them); those deletions were **not** committed. Push from the machine that has the full tree.
To take AUDIT 2's commits from the worker copy first:

```sh
cd D:\Claude\launches\2026-12-15-arrhon
git pull <path-or-remote-of-the-worker-copy> main   # fast-forward: AUDIT 2 commits sit on top of 4c13e88
```

GitHub (the repo does not exist yet; create it, then push):

```sh
cd D:\Claude\launches\2026-12-15-arrhon
gh repo create arrhonxyz/arrhon --public --source . --remote origin --description "Dev bonds for Robinhood Chain coins"
git push -u origin main
```

If you prefer to create the repo on github.com first:

```sh
git remote add origin https://github.com/arrhonxyz/arrhon.git
git push -u origin main
```

Commits are authored as `arrhonxyz <arrhonxyz@users.noreply.github.com>`. To use your own identity, run this before pushing:

```sh
git config user.name "<your name>"
git config user.email "<your email>"
git rebase --root --exec "git commit --amend --no-edit --reset-author"
```

npm (the name `arrhon` was free on 15 Dec):

```sh
cd cli
npm login
npm publish --access public
```

## Run it again

See README.md. In short: `npm ci`, then `forge install foundry-rs/forge-std@v1.9.4 --no-git` in `contracts/`, then `npm run build`, then `npm start`, and open http://127.0.0.1:5500.
