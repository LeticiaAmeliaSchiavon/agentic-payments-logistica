import { describe, expect, it } from "vitest";
import { verifyTypedData } from "viem";
import { createKmsSigner } from "../src/kms-signer.js";
import { createFakeKms } from "../../../test-utils/fake-kms.js";
import { formatUsdc, parseUsdc } from "../src/money.js";

const typed = {
  domain: { name: "USDC", version: "2", chainId: 84532, verifyingContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as const },
  types: { Ping: [{ name: "n", type: "uint256" }] },
  primaryType: "Ping" as const,
  message: { n: 1n },
};

describe("signer KMS", () => {
  it("produz assinaturas EIP-712 válidas (inclusive quando o KMS devolve s alto)", async () => {
    const kms = createFakeKms();
    const signer = await createKmsSigner(kms, "alias/teste");
    for (let i = 0; i < 20; i++) {
      const msg = { ...typed, message: { n: BigInt(i) } };
      const sig = await signer.signTypedData(msg as never);
      expect(await verifyTypedData({ ...msg, address: signer.address, signature: sig })).toBe(true);
    }
    expect(kms.state.signCalls).toBe(20);
  });
});

describe("money", () => {
  it("converte sem ponto flutuante", () => {
    expect(parseUsdc("0.05")).toBe(50000);
    expect(parseUsdc("0.03")).toBe(30000);
    expect(parseUsdc("0")).toBe(0);
    expect(formatUsdc(50000)).toBe("0.05");
    expect(formatUsdc(0)).toBe("0.00");
    expect(() => parseUsdc("-1")).toThrow();
    expect(() => parseUsdc("0.0000001")).toThrow();
    expect(() => parseUsdc("1e3")).toThrow();
  });
});
