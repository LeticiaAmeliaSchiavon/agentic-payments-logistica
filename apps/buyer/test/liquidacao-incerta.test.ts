import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createSellerApp } from "../../seller/src/app.js";
import { createFakeFacilitator } from "../../../test-utils/fake-facilitator.js";
import { createFakeKms } from "../../../test-utils/fake-kms.js";
import { createKmsSigner } from "../src/kms-signer.js";
import { InMemoryLedger } from "../src/ledger.js";
import { PRECOS_PADRAO, USDC_BASE_SEPOLIA } from "../src/config.js";
import { criarFetchPagante } from "../src/payment-guard.js";
import { criarFerramentas } from "../src/seller-tools.js";
import { parseUsdc } from "../src/money.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";
let server: Server;
let baseUrl: string;
beforeAll(async () => {
  server = createSellerApp({ payTo: PAY_TO, facilitator: createFakeFacilitator("eip155:84532", { liquidacao: "falha-com-tx" }) }).listen(0);
  await new Promise((r) => server.once("listening", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

describe("liquidação com falha mas com hash de transação", () => {
  it("mantém a reserva (conta contra o teto) e registra PAGAMENTO_INCERTO", async () => {
    const ledger = new InMemoryLedger();
    const t = await ledger.criarTarefa({ owner: "t", pedido: "p", teto: parseUsdc("0.04") });
    const fp = criarFetchPagante({
      config: {
        sellerBaseUrl: baseUrl, network: "eip155:84532", usdcAsset: USDC_BASE_SEPOLIA.toLowerCase(), sellerPayTo: PAY_TO,
        precosEsperados: PRECOS_PADRAO, tetoPadrao: 0, tetoMaximo: parseUsdc("0.10"), bedrockModelId: "n/a", agentMode: "rules",
      },
      ledger, taskId: t.taskId, signer: await createKmsSigner(createFakeKms(), "k"),
    });
    const f = criarFerramentas(baseUrl, fp);
    const r1 = await f.consultarPontualidade("SP", "RJ");
    expect(r1.ok).toBe(false);
    const depois = (await ledger.obter(t.taskId))!;
    expect(depois.reservado).toBe(parseUsdc("0.02"));
    expect(depois.disponivel).toBe(parseUsdc("0.02"));
    expect((await ledger.eventos(t.taskId)).map((e) => e.tipo)).toContain("PAGAMENTO_INCERTO");
    // O valor incerto continua contando: uma compra de 0,03 agora é bloqueada antes de assinar
    const r2 = await f.cotarExpressa({ origem: "SP", destino: "RJ", pesoKg: 5, volumeM3: 0.01, coleta: "2026-12-09T14:00:00-03:00", prazo: "2026-12-11T12:00:00-03:00" });
    expect(r2.ok).toBe(false);
    expect(JSON.stringify(r2)).toMatch(/TETO_INSUFICIENTE/);
  });
});
