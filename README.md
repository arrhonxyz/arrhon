# Arrhon

Dev bonds for Robinhood Chain coins. The dev locks ETH against their own bag. If the bag moves before the unlock date,
anyone can slash the bond: it market-buys the coin and burns it. No admin, no oracle, no vote.

> *arrha* (Latin): earnest money, the deposit you forfeit if you break the deal.

This repository holds the contracts (Foundry), a Node server that runs them on a **local anvil fork** of Robinhood
Chain, a read-only research job on live Pons data, the website, and the `arrhon` CLI. **Nothing here is deployed on
Robinhood Chain, and nothing in it sends a transaction to a live chain.**

## Post-quantum release key

A bond can carry a WOTS+ release key (hash-based, keccak256, w = 16, 67 chains, from
[CANARIUM](contracts/src/WotsVerifier.sol)). `postPQ(token, pledge, unlockAt, pqKey)` stores the key hash; after the
unlock date the ETH moves only with `releasePQ(id, recipient, pubSeed, sig)`, a 2,144-byte signature over
`(chainid, bond contract, bondId, recipient, nonce)`. Any wallet may submit it; its ECDSA key only pays gas.
`rotatePQ` signs the next key hash and retires the current key; release ends the bond, so every key signs once.
`release(id)` reverts with `PQKeyRequired` on such bonds. `slash` is unchanged, and bonds posted with `post` keep the
old release by the dev wallet. Gas (forge, execution): postPQ 205,871, releasePQ 246,033, rotatePQ 226,555.

What it does **not** make post-quantum: the ECDSA wallets that sign every transaction, the dev's bag, Pons coins and
Robinhood Chain accounts. If the key seed is lost, a PQ bond cannot be released. Scheme and numbers: `/docs#pq`.
JS signer: `server/wots.mjs` (runs in Node and in the browser; `scripts/pq-vector.mjs` writes the vector that
`PQ.t.sol` verifies on chain). Home page `#pq` runs the whole round trip on the fork; `/app` posts with a key by default
and hands you the seed once as a file.

## Run it

Needs Node 20+ and [Foundry](https://getfoundry.sh) (`forge`, `anvil`).

```sh
npm ci
(cd contracts && forge install foundry-rs/forge-std@v1.9.4 --no-git)   # once
npm run build            # web-src/ -> web/ and web-launched/
npm start                # http://127.0.0.1:5500
```

`npm start` boots, in order:

1. a **read-only proxy** on `127.0.0.1:5502` in front of the public Robinhood Chain RPC. It only forwards an allowlist
   of read methods (`eth_call`, `eth_getLogs`, `eth_getBalance`, ...) and refuses every send or signing method;
2. an **anvil fork** of Robinhood Chain on `127.0.0.1:5501` that forks through that proxy (so even anvil cannot reach
   the live chain with a write);
3. `forge build` if `contracts/out` is missing, then deploys `PonsBurner`, `Reserve` and `ArrhonBond` **on the fork**;
4. seeds a few demo bonds: real recent Pons coins, posted by their real deployers, impersonated on the fork only;
5. the site and `/api/*` on `127.0.0.1:5500`, and the dev-sell research (refreshed every 30 minutes).

Pages: `/` home, `/app` try-it on the fork, `/bonds` board, `/verify` tests + source, `/status` data sources,
`/docs`, `/manifesto`, `/admin`.

The public Robinhood Chain RPC is not an archive node: some minutes after the fork block it stops serving that
block's state, and the fork can no longer read anything it has not cached. When a write hits that error the server
re-forks at the latest block, redeploys and re-seeds (about 20 s; the API answers 503 meanwhile and the pages retry).
Bonds on the old fork are gone after that: it is a demo fork.

`cli/` has no dependencies and no lockfile, so it needs no install step (`npm ci` there fails by design; `npm test`
in the root already runs the CLI tests).

Set `ARRHON_NO_FORK=1` to serve the site without anvil. The server only answers for `127.0.0.1:PORT` and
`localhost:PORT` (DNS-rebinding guard); add public host names with `ALLOWED_HOSTS`. All settings are in `.env.example`.

## Tests

```sh
npm test                 # server units + CLI smoke tests (node --test)
npm run test:forge       # forge test on a local fork (unit + fork tests on real Pons coins), writes docs/forge-test.txt + docs/gas.txt
cd contracts && forge test   # same, without picking a live coin for the real-coin test
node scripts/e2e.mjs     # click-through against a running npm start (needs a Playwright Chromium)
node scripts/e2e-pq.mjs  # post-quantum key: home demo round trip + /app form, writes docs/pq-demo.json
node scripts/e2e-admin.mjs  # admin login, launch gate, CA copy button on a second, fork-less server (port 5510)
node scripts/slop-lint.mjs  # design lint of every built page
node scripts/secret-scan.mjs [--history]
node scripts/shots.mjs   # screenshots of every page at 1440 and 390 into shots/, fails on console errors or horizontal scroll
```

Forge tests (50) include: post locks ETH and pays the 1% reserve fee; pledge above balance reverts; wrong poster reverts;
dev keeps the bag so slash reverts; dev sells part so slash buys on the curve and burns; slash after graduation buys on
the v4 pool and burns; a big bond that graduates the coin mid-buy; min-out protection; release after the date;
reentrancy on release; dust ETH left in the burner cannot block a slash; a live recent coin end to end. Post-quantum
key (21): valid release pays the named recipient, a flipped bit / another key / another recipient / another bond
reverts, replay reverts, release before the date reverts, the ECDSA release is refused for PQ bonds, old bonds keep
working, slash unaffected, rotation retires the old key, the JS signer's vector releases on chain, and on the fork a
real Pons launch plus a live recent coin released with a WOTS+ signature.

## CLI

`cli/` is the npm package `arrhon` (zero dependencies, Node 20+). See [cli/README.md](cli/README.md).

```sh
npx arrhon research      # live Pons dev-sell stats, read-only
npx arrhon bonds         # bonds on a running Arrhon server's fork
npx arrhon check 1 --fork
```

## Admin and the launch gate

`node scripts/admin-hash.mjs [password]` writes `ADMIN_HASH` (scrypt) and `SESSION_SECRET` to `.env` (without an
argument it generates a password and saves it to the git-ignored `ADMIN-PASSWORD.txt`). Restart `npm start`, open
`/admin`, log in once (12 h session, HttpOnly SameSite=Strict cookie, rate-limited login), set the token CA and buy
URL, and switch **Launched** on.

`npm run build` produces two sites: `web/` (pre-launch: no ticker, no CA, no buy link; the build fails if the ticker
leaks in) and `web-launched/`. The server serves whichever matches the Launched switch.

## Architecture

```
contracts/       ArrhonBond (post / slash / release, postPQ / releasePQ / rotatePQ), WotsVerifier (WOTS+ library), PonsBurner (curve or v4 pool buy -> 0xdEaD), Reserve (1% fee, buyback + burn)
server/          proxy.mjs (read-only RPC allowlist), fork.mjs (anvil + deploy + impersonation), bonds.mjs (API logic),
                 research.mjs (dev-sell stats), admin.mjs (login + config), limit.mjs (rate limit), env.mjs,
                 wots.mjs (WOTS+ keygen / sign / verify, shared with the browser)
serve.mjs        HTTP server: static site + /api/*, CSP and security headers, same-origin + rate limit on writes
web-src/         the UI layer only (HTML partials, CSS, ES modules, art). A redesign only touches this folder.
cli/             the arrhon npm package
scripts/         build-web, forge-test, admin-hash, stills (hero still from the 3D scene), shots, e2e, gen-art
docs/            forge output and gas report shown on /verify
```

## Honest limits

- The bond watches **only the wallet that posted it**. A dev who holds the coin in other wallets is not covered.
- A slash is a market buy, so it can be **sandwiched**. The caller sets `minBurned`; the server quotes the slash with
  an `eth_call` and sets min-out to 97% of that quote. But the caller chooses `minBurned`, so a dev who broke the
  pledge could buy, slash with min-out 0 and sell in one transaction and win back part of the bond (AUDIT-1.md, H2).
  A cross-block reference price is required before any on-chain deployment. The server's 97% quote comes from the
  same block as the slash, so it does not help against that attack either.
- The local anvil fork (`127.0.0.1:5501`) has no Host or Origin check of its own. Anything on the machine (or a web page
  using DNS rebinding) can change the demo state. It holds no keys and cannot reach the live chain with a write
  (AUDIT-2.md, A-1).
- A bond is a signal from an honest dev. It is not a guarantee and it pays nobody back.
- The research number is aggregate only (share of recent Pons dev wallets that sold within 1 h / 24 h, median time
  to first sale). There is deliberately no per-coin score and no scanner.
- Planned, not built: a v2 "fee bond" where the coin's creator fees form the bond; the `$ARRHON` reserve buyback goes
  live only once the contracts are deployed.

## License

MIT, see [LICENSE](LICENSE).
