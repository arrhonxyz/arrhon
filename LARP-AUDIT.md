# LARP audit: every public claim and its evidence

Status key: **REAL** = runs and is checked; **DEMO** = real code on a local fork, labelled "local fork demo" on the
site; **PLANNED** = labelled planned on the site. Last checked 2026-12-15 04:40 UTC, after AUDIT 2 fixes (AUDIT-2.md).

| # | Claim (where) | Status | Evidence |
| --- | --- | --- | --- |
| 1 | "72.8% of Pons devs who held their coin sold some of it within the first hour" (home live card, /app) | REAL | `server/research.mjs` + `cli/lib/research.mjs`: newest 200 Pons launches >= 25 h old (Pons API), ERC-20 Transfer logs of each deployer in the first 24 h (Robinhood Chain RPC). Sample size, method and computed time (UTC) are printed next to the number; `/api/research`; same code in `npx arrhon research`. The number refreshes every 30 min, so it moves. |
| 2 | Live block (home) | REAL | `/api/live-block` -> `eth_getBlockByNumber latest` on the public Robinhood Chain RPC, polled every 4 s while visible. |
| 3 | "Anyone can call slash(id); the contract reads balanceOf(dev)" | REAL (fork) | `contracts/src/ArrhonBond.sol` `slash` has no access control and calls `IERC20(token).balanceOf(dev)`; tests `test_slash_devKeepsBag_reverts`, `test_slash_devSellsPart_buysOnCurveAndBurns`. |
| 4 | "No admin, no oracle, no vote"; "nobody can unlock it early, us included" | REAL | ArrhonBond has no owner, no pause, no upgrade path; `release` requires `msg.sender == dev` and `block.timestamp >= unlockAt` (`test_release_beforeDateReverts`, `test_release_wrongCallerReverts`). |
| 5 | "A slash buys the coin on its Pons curve or pool and burns it" | REAL (fork) | `PonsBurner.buyAndBurn`; tests `..._buysOnCurveAndBurns`, `test_slash_afterGraduation_buysOnPoolAndBurns`, `test_slash_bigBondGraduatesMidBuy_spendsRestOnPool`; e2e on the running fork burned 217.59M DRCHM to 0xdEaD (LOG.md). |
| 6 | "1% of the bond goes to the reserve" | REAL (fork) / PLANNED (on chain) | `FEE_BPS = 100`; `testFuzz_fee_isOnePercent`; token section labels the reserve "Planned". |
| 7 | "Reserve: no withdraw function, anyone can make it buy and burn" | REAL (fork) / PLANNED | `contracts/src/Reserve.sol`; `test_reserve_buybackBurnsArrhonStandIn`, `test_reserve_onlySetterOnce`. Labelled Planned. |
| 8 | Min-out protection against sandwiching | REAL, PARTIAL | `slash(id, minBurned)` -> `BurnedTooLittle`; server quotes with `eth_call`, min-out = 97% (`server/bonds.mjs` `SLIPPAGE_BPS`); `test_slash_minOutProtects`. The caller picks `minBurned`, so an atomic self-sandwich is still possible: stated on /docs and README, open HIGH in AUDIT-1.md. |
| 9 | Try-it: post, move the bag, slash, with numbers from the fork | DEMO | `/app` + home; `scripts/e2e.mjs` 32/32 (AUDIT 2). The fork re-forks at the latest block when the public RPC stops serving its old state. Labelled "Local fork demo"; the deployer is impersonated on the fork only, stated on the page. |
| 10 | Bond board with Check now | DEMO | `/bonds`, `POST /api/bonds/:id/check` runs slash as `eth_call` first and sends only if it succeeds (on the fork). Labelled "Local fork demo". |
| 11 | POST A BOND form | DEMO | `POST /api/bonds` on the fork; labelled "Local fork demo", "Nothing is sent to Robinhood Chain". |
| 12 | Gas numbers (docs) | REAL | `docs/gas.txt` from `forge test --gas-report`; post ~165k, check < 15k, release ~40k, slash 41k (refused) to 1.3M (crosses graduation). |
| 13 | "29 passing tests" | REAL | `docs/forge-test.txt` (re-run in AUDIT 2: 29 passed, 0 failed, 0 skipped, live coin STOA); shown on /verify. |
| 14 | "Nothing is deployed on Robinhood Chain" | REAL | No deploy script targets a live RPC; `FORK_RPC` must be localhost (`server/env.mjs`); the proxy refuses send/sign methods; the CLI RPC client refuses them too. |
| 15 | Token: ticker, CA, buy link | PLANNED | Hidden in `web/` (build fails on a ticker leak); shown only in `web-launched/` after the admin sets the CA and flips Launched. `scripts/e2e-admin.mjs` 10/10 checks the flip both ways, the CA line and its Copy button. |
| 16 | v2 fee bond | PLANNED | Named as planned in /docs and README only. |

Not claimed anywhere: insurance, guarantees, per-coin scores, a scanner, any live deployment, user counts, TVL.
