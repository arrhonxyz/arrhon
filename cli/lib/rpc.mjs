// Minimal JSON-RPC client (Node >= 20 fetch, no dependencies). readOnly refuses every method that sends or signs.
const SEND_METHODS = /^(eth_sendRawTransaction|eth_sendTransaction|eth_sign|eth_signTransaction|personal_)/;
const sleep = (ms) => new Promise((t) => setTimeout(t, ms));

export class RpcError extends Error {
  constructor(message, code, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export function createRpc(url, { readOnly = false, timeoutMs = 25_000, retries = 3 } = {}) {
  let id = 0;
  async function call(method, params = []) {
    if (readOnly && SEND_METHODS.test(method)) throw new RpcError(`${method} refused: this RPC is read-only`, -32601);
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await sleep(400 * (attempt + 1));
          continue;
        }
        const j = await res.json();
        if (j.error) throw new RpcError(j.error.message || "rpc error", j.error.code, j.error.data);
        return j.result;
      } catch (e) {
        if (e instanceof RpcError || attempt >= retries) throw e;
        await sleep(400 * (attempt + 1));
      }
    }
  }
  return { url, call };
}

export const toHex = (n) => "0x" + BigInt(n).toString(16);
export const padAddr = (a) => "0x" + a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
