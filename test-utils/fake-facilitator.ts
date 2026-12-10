import type { FacilitatorClient } from "@x402/core/server";
import { verifyTypedData } from "viem";

/**
 * Facilitador falso para testes offline. Verifica a assinatura EIP-712 de verdade
 * (com viem), mas "liquida" sem tocar a blockchain.
 * NÃO use fora de testes.
 */
export function createFakeFacilitator(
  network = "eip155:84532",
  opts: { liquidacao?: "ok" | "falha-com-tx" } = {},
): FacilitatorClient & { settled: unknown[] } {
  const settled: unknown[] = [];
  const checar = async (payload: any, req: any) => {
    const auth = payload?.payload?.authorization;
    const sig = payload?.payload?.signature;
    if (!auth || !sig) return { ok: false, motivo: "payload sem authorization/signature" };
    if (auth.to.toLowerCase() !== req.payTo.toLowerCase()) return { ok: false, motivo: "destinatário" };
    if (BigInt(auth.value) !== BigInt(req.amount)) return { ok: false, motivo: "valor" };
    const valid = await verifyTypedData({
      address: auth.from,
      domain: {
        name: req.extra?.name,
        version: req.extra?.version,
        chainId: 84532,
        verifyingContract: req.asset,
      },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: auth.from,
        to: auth.to,
        value: BigInt(auth.value),
        validAfter: BigInt(auth.validAfter),
        validBefore: BigInt(auth.validBefore),
        nonce: auth.nonce,
      },
      signature: sig,
    });
    return valid ? { ok: true, payer: auth.from as string } : { ok: false, motivo: "assinatura inválida" };
  };

  return {
    settled,
    async getSupported() {
      return { kinds: [{ x402Version: 2, scheme: "exact", network: network as `${string}:${string}` }], extensions: [], signers: {} };
    },
    async verify(payload, req) {
      const r = await checar(payload, req);
      return r.ok ? { isValid: true, payer: r.payer } : { isValid: false, invalidReason: r.motivo };
    },
    async settle(payload, req) {
      const r = await checar(payload, req);
      if (!r.ok) return { success: false, errorReason: r.motivo, transaction: "", network: req.network };
      const tx = `0x${(settled.length + 1).toString(16).padStart(64, "f")}`;
      if (opts.liquidacao === "falha-com-tx")
        return { success: false, errorReason: "invalid_exact_evm_transaction_failed", errorMessage: "receipt timeout", transaction: tx, network: req.network };
      settled.push({ tx, amount: req.amount, payTo: req.payTo });
      return { success: true, payer: r.payer, transaction: tx, network: req.network };
    },
  };
}
