// Minimal JSON-RPC client (Node >= 20 fetch, no dependencies). readOnly allows only an explicit list of read methods,
// so nothing that sends, signs or changes node state can pass.
export const READ_METHODS = new Set([
  "eth_chainId", "net_version", "web3_clientVersion", "eth_blockNumber", "eth_getBlockByNumber", "eth_getBlockByHash",
  "eth_getBalance", "eth_getCode", "eth_getStorageAt", "eth_getTransactionCount", "eth_call", "eth_estimateGas",
  "eth_getLogs", "eth_getTransactionByHash", "eth_getTransactionReceipt", "eth_gasPrice", "eth_maxPriorityFeePerGas",
  "eth_feeHistory", "eth_getProof", "eth_getBlockReceipts",
]);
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
    if (readOnly && !READ_METHODS.has(method)) throw new RpcError(`${method} refused: this RPC is read-only`, -32601);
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
