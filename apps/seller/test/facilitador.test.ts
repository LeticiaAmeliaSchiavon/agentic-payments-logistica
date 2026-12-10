import { describe, expect, it } from "vitest";
import { GetSecretValueCommand } from "@aws-sdk/client-secrets-manager";
import { criarFacilitador } from "../src/facilitador.js";

const segredo = (valor: unknown) => ({
  pedidos: [] as unknown[],
  async send(cmd: unknown) {
    this.pedidos.push(cmd);
    if (!(cmd instanceof GetSecretValueCommand)) throw new Error("comando inesperado");
    return { SecretString: typeof valor === "string" ? valor : JSON.stringify(valor) };
  },
});

describe("escolha do facilitador", () => {
  it("sem segredo CDP usa o x402.org", async () => {
    expect((await criarFacilitador({})).tipo).toBe("x402.org");
  });

  it("com segredo CDP lê o Secrets Manager e usa a API da Coinbase", async () => {
    const sm = segredo({ id: "id-ficticio", privateKey: "chave-ficticia" });
    const f = await criarFacilitador({ cdpSecretName: "x402/cdp-api-key", secrets: sm });
    expect(f.tipo).toBe("cdp");
    expect((sm.pedidos[0] as GetSecretValueCommand).input.SecretId).toBe("x402/cdp-api-key");
    expect(JSON.stringify(f.client)).toMatch(/api\.cdp\.coinbase\.com/);
    expect(JSON.stringify(f.client)).not.toMatch(/chave-ficticia/); // segredo não fica exposto no objeto serializado
  });

  it("segredo sem os campos esperados falha com mensagem clara", async () => {
    await expect(criarFacilitador({ cdpSecretName: "s", secrets: segredo({ name: "x" }) })).rejects.toThrow(/"id" e "privateKey"/);
    await expect(criarFacilitador({ cdpSecretName: "s", secrets: segredo("não é json") })).rejects.toThrow(/JSON válido/);
  });
});
