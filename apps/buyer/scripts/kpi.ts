/**
 * KPI: custo médio do frete por envio que atende ao prazo.
 * Compara, nos MESMOS 20 envios simulados:
 *   - Estratégia inicial: sempre contratar a rede expressa, a mais barata que cumpre o prazo
 *     (como a operação decide hoje, por telefone, sem comparar redes nem histórico).
 *   - Agente: política de compra de informação via x402 (modo regras).
 * Roda 100% local (seller real + facilitador e KMS falsos). Uso: npm run kpi -w apps/buyer
 */
import type { AddressInfo } from "node:net";
import { createSellerApp } from "../../seller/src/app.js";
import { cotarExpressa } from "../../seller/src/data.js";
import { createFakeFacilitator } from "../../../test-utils/fake-facilitator.js";
import { createFakeKms } from "../../../test-utils/fake-kms.js";
import { createKmsSigner } from "../src/kms-signer.js";
import { InMemoryLedger } from "../src/ledger.js";
import { PRECOS_PADRAO, USDC_BASE_SEPOLIA, type BuyerConfig } from "../src/config.js";
import { criarFetchPagante } from "../src/payment-guard.js";
import { criarFerramentas, type ParametrosEnvio } from "../src/seller-tools.js";
import { decidirPorRegras } from "../src/agent/rules-agent.js";
import { formatUsdc, parseUsdc } from "../src/money.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";
const rotas = [["SP", "RJ"], ["SP", "BH"], ["SP", "CWB"], ["RJ", "BH"]] as const;
const prazosHoras = [36, 46, 52, 80, 100, 130, 200, 240];

// 20 envios determinísticos (dados fictícios)
const casos: ParametrosEnvio[] = Array.from({ length: 20 }, (_, i) => {
  const [origem, destino] = rotas[i % rotas.length];
  const coleta = new Date(Date.parse("2026-12-09T14:00:00-03:00") + (i % 3) * 3_600_000);
  return {
    origem,
    destino,
    pesoKg: [3, 5, 8, 12, 20][i % 5],
    volumeM3: 0.01,
    coleta: coleta.toISOString(),
    prazo: new Date(coleta.getTime() + prazosHoras[(i * 3) % prazosHoras.length] * 3_600_000).toISOString(),
    toleranciaReais: [0, 10, 5][i % 3],
  };
});

const server = createSellerApp({ payTo: PAY_TO, facilitator: createFakeFacilitator() }).listen(0);
await new Promise((r) => server.once("listening", r));
const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const config: BuyerConfig = {
  sellerBaseUrl: baseUrl, network: "eip155:84532", usdcAsset: USDC_BASE_SEPOLIA.toLowerCase(), sellerPayTo: PAY_TO,
  precosEsperados: PRECOS_PADRAO, tetoPadrao: parseUsdc("0.05"), tetoMaximo: parseUsdc("0.10"), bedrockModelId: "n/a", agentMode: "rules",
};
const signer = await createKmsSigner(createFakeKms(), "fake");

const linhas: string[] = [];
let somaBase = 0, nBase = 0, somaAg = 0, nAg = 0, gastoTotal = 0;
for (const [i, c] of casos.entries()) {
  const exp = cotarExpressa(c)!.cotacoes.filter((q) => Date.parse(q.entregaPrevista) <= Date.parse(c.prazo)).sort((a, b) => a.precoReais - b.precoReais)[0];
  if (exp) { somaBase += exp.precoReais; nBase++; }

  const ledger = new InMemoryLedger();
  const t = await ledger.criarTarefa({ owner: "kpi", pedido: `caso ${i + 1}`, teto: config.tetoPadrao });
  const d = await decidirPorRegras(c, criarFerramentas(baseUrl, criarFetchPagante({ config, ledger, taskId: t.taskId, signer })));
  const gasto = (await ledger.obter(t.taskId))!.gasto;
  gastoTotal += gasto;
  if (d.atende && d.precoReais !== undefined) { somaAg += d.precoReais; nAg++; }
  linhas.push(
    `| ${i + 1} | ${c.origem}-${c.destino} | ${c.pesoKg} | ${Math.round((Date.parse(c.prazo) - Date.parse(c.coleta)) / 3_600_000)} h | ${exp ? exp.precoReais.toFixed(2) : "—"} | ${d.precoReais?.toFixed(2) ?? "—"} | ${d.fonte} | ${formatUsdc(gasto)} |`,
  );
}
server.close();

const mBase = somaBase / nBase, mAg = somaAg / nAg;
console.log("| # | Rota | kg | Prazo | Inicial (R$) | Agente (R$) | Fonte | Gasto USDC |\n|---|---|---|---|---|---|---|---|");
console.log(linhas.join("\n"));
console.log(`\nEnvios que atendem ao prazo: inicial ${nBase}/20 · agente ${nAg}/20`);
console.log(`Custo médio por envio no prazo: inicial R$ ${mBase.toFixed(2)} · agente R$ ${mAg.toFixed(2)}`);
console.log(`Variação: R$ ${(mBase - mAg).toFixed(2)} por envio (${(((mBase - mAg) / mBase) * 100).toFixed(1)}%)`);
console.log(`Gasto com consultas (USDC de teste, separado do frete): ${formatUsdc(gastoTotal)} no total`);
