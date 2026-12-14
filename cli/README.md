# arrhon

Command line for [Arrhon](https://arrhon.xyz): dev bonds for Robinhood Chain coins. A coin's dev locks ETH against
their own bag. If the bag moves before the unlock date, anyone can slash the bond: it market-buys the coin and burns it.

Node 20 or newer, no dependencies.

```sh
npx arrhon --help
npx arrhon research            # live Pons dev-sell stats (read-only)
```

## Commands

| Command | What it does |
| --- | --- |
| `arrhon research [--sample 200] [--json] [--rpc URL]` | Of the newest Pons launches that are at least 25 h old: how many dev wallets sold within 1 h and 24 h, and the median time to the first sale. Reads the Pons API and Robinhood Chain logs. Read-only. |
| `arrhon bonds [--api URL] [--json]` | Lists every bond on an Arrhon server's local fork. |
| `arrhon check <id> --fork` | Runs `slash` as a call first and only sends it (on the fork) when it would succeed. |
| `arrhon post --token 0x.. --eth 0.5 --pledge-pct 100 --days 7 --fork` | Posts a bond as the coin's real Pons deployer, impersonated on the local fork. `--pledge N` takes a token amount instead. |
| `arrhon move <id> [--pct 25] --fork` | Demo: the dev sells part of the bag on the Pons curve (or sends it away after graduation). |
| `arrhon slash <id> --fork` | Same as `check`. |
| `arrhon release <id> --fork` | The dev takes the bond back after the unlock date. |

`--api` defaults to `http://127.0.0.1:5500` (or `ARRHON_API`). Start the server from the main repository with
`npm start`: it boots a read-only proxy, an anvil fork of Robinhood Chain and the Arrhon contracts on that fork.

## Safety

- Every write command needs `--fork` and goes to the Arrhon server's local fork API. The tool has no code path that
  signs or sends a transaction to Robinhood Chain, and its RPC client refuses `eth_send*` and signing methods.
- `research` is aggregate only: it prints totals, never a per-coin score.

## Honest limits

Arrhon watches only the wallet that posted the bond: a dev who holds coins in other wallets is not covered. The slash
is a market buy, so it can be sandwiched; the server quotes it with an `eth_call` and sets min-out to 97% of that quote.
A bond is a signal from an honest dev, not a guarantee.

MIT license.
