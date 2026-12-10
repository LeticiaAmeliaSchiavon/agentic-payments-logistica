import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createSellerApp } from "../../seller/src/app.js";
import { createFakeFacilitator } from "../../../test-utils/fake-facilitator.js";
import { createFakeKms } from "../../../test-utils/fake-kms.js";
import { createKmsSigner } from "../src/kms-signer.js";
import { InMemoryLedger } from "../src/ledger.js";
import { PRECOS_PADRAO, USDC_BASE_SEPOLIA, type BuyerConfig } from "../src/config.js";
import { criarFetchPagante } from "../src/payment-guard.js";
import { criarFerramentas, type ParametrosEnvio } from "../src/seller-tools.js";
import { decidirPorRegras } from "../src/agent/rules-agent.js";
import { coletarDados, montarOpcoes } from "../src/agent/opcoes.js";
import { formatUsdc, parseUsdc } from "../src/money.js";

const PAY_TO = "0x2222222222222222222222222222222222222222";
const facilitador = createFakeFacilitator();
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = createSellerApp({ payTo: PAY_TO, facilitator: facilitador, agora: () => new Date("2026-12-09T13:00:00-03:00") });
  server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

/** Pedido de exemplo: "Preciso entregar até sexta às 12h. Aceito pagar até R$ 10 a mais por melhor histórico." */
const PEDIDO: ParametrosEnvio = {
  origem: "SP",
  destino: "RJ",
  pesoKg: 5,
  volumeM3: 0.01,
  coleta: "2026-12-09T14:00:00-03:00",
  prazo: "2026-12-11T12:00:00-03:00",
  toleranciaReais: 10,
};

async function executar(p: ParametrosEnvio, teto: string, payTo = PAY_TO) {
  const config: BuyerConfig = {
    sellerBaseUrl: baseUrl,
    network: "eip155:84532",
    usdcAsset: USDC_BASE_SEPOLIA.toLowerCase(),
    sellerPayTo: payTo.toLowerCase(),
    precosEsperados: PRECOS_PADRAO,
    tetoPadrao: parseUsdc("0.05"),
    tetoMaximo: parseUsdc("0.10"),
    bedrockModelId: "n/a",
    agentMode: "rules",
  };
  const kms = createFakeKms();
  const signer = await createKmsSigner(kms, "fake");
  const ledger = new InMemoryLedger();
  const tarefa = await ledger.criarTarefa({ owner: "teste", pedido: "cenário", teto: parseUsdc(teto) });
  const fp = criarFetchPagante({ config, ledger, taskId: tarefa.taskId, signer });
  const { ferramentas, dados } = coletarDados(criarFerramentas(baseUrl, fp));
  const decisao = await decidirPorRegras(p, ferramentas);
  const opcoes = montarOpcoes(dados, p.prazo, decisao.transportadora);
  const final = (await ledger.obter(tarefa.taskId))!;
  return { decisao, opcoes, final, eventos: await ledger.eventos(tarefa.taskId), signCalls: kms.state.signCalls };
}

describe("cenários do desafio (seller real + facilitador falso + KMS falso)", () => {
  it("Compra útil: pontualidade paga muda a escolha para Flecha Log (teto 0,05)", async () => {
    const r = await executar(PEDIDO, "0.05");
    expect(r.decisao.transportadora).toBe("Flecha Log");
    expect(r.decisao.dadosPagos).toEqual(["rede-expressa (0,03)", "pontualidade (0,02)"]);
    expect(formatUsdc(r.final.gasto)).toBe("0.05");
    expect(r.final.reservado).toBe(0);
    expect(r.eventos.filter((e) => e.tipo === "PAGAMENTO_CONFIRMADO")).toHaveLength(2);
    // comparativo: 3 expressas, 2 cumprem o prazo, escolhida marcada e com pontualidade
    expect(r.opcoes.map((o) => [o.transportadora, o.cumprePrazo, o.escolhida])).toEqual([
      ["JaJa Express", true, false],
      ["Flecha Log", true, true],
      ["Turbo Entregas", false, false],
    ]);
    expect(r.opcoes[1].pontualidade).toBe(95.1);
  });

  it("Compra útil (condição alterada): tolerância de R$ 5 -> concorrente mais barato vence sem pontualidade", async () => {
    const r = await executar({ ...PEDIDO, toleranciaReais: 5 }, "0.05");
    expect(r.decisao.transportadora).toBe("JaJa Express");
    expect(formatUsdc(r.final.gasto)).toBe("0.03");
  });

  it("Teto insuficiente: com 0,03 a consulta de 0,02 é bloqueada ANTES da assinatura", async () => {
    const r = await executar(PEDIDO, "0.03");
    expect(r.decisao.transportadora).toBe("JaJa Express");
    expect(r.decisao.bloqueios.join()).toMatch(/TETO_INSUFICIENTE/);
    expect(formatUsdc(r.final.gasto)).toBe("0.03");
    expect(r.signCalls).toBe(1); // só a compra autorizada chegou ao KMS
    const bloqueado = r.eventos.find((e) => e.tipo === "PAGAMENTO_BLOQUEADO");
    expect(bloqueado).toMatchObject({ rota: "/historico/pontualidade", valorUSDC: "0.02" });
  });

  it("Dados gratuitos suficientes: prazo folgado, gasto zero", async () => {
    const r = await executar({ ...PEDIDO, prazo: "2026-12-19T12:00:00-03:00" }, "0.05");
    expect(r.decisao.fonte).toBe("tabela-publica");
    expect(r.final.gasto).toBe(0);
    expect(r.signCalls).toBe(0);
  });

  it("Teto zero desativa compras", async () => {
    const r = await executar(PEDIDO, "0");
    expect(r.decisao.atende).toBe(false);
    expect(r.signCalls).toBe(0);
    expect(r.final.gasto).toBe(0);
  });

  it("Destinatário fora da allowlist é bloqueado antes de assinar", async () => {
    const r = await executar(PEDIDO, "0.05", "0x3333333333333333333333333333333333333333");
    expect(r.signCalls).toBe(0);
    expect(r.eventos[0]).toMatchObject({ tipo: "PAGAMENTO_BLOQUEADO" });
    expect(String(r.eventos[0].motivo)).toMatch(/destinatário/);
  });
});

describe("execução única da tarefa", () => {
  it("uma segunda execução da mesma tarefa (reentrega da Lambda) não compra de novo", async () => {
    const { executarTarefa } = await import("../src/tasks.js");
    const config: BuyerConfig = {
      sellerBaseUrl: baseUrl, network: "eip155:84532", usdcAsset: USDC_BASE_SEPOLIA.toLowerCase(), sellerPayTo: PAY_TO.toLowerCase(),
      precosEsperados: PRECOS_PADRAO, tetoPadrao: parseUsdc("0.05"), tetoMaximo: parseUsdc("0.10"), bedrockModelId: "n/a", agentMode: "rules",
    };
    const kms = createFakeKms();
    const signer = await createKmsSigner(kms, "fake");
    const ledger = new InMemoryLedger();
    const t = await ledger.criarTarefa({ owner: "x", pedido: "p", parametros: PEDIDO, teto: parseUsdc("0.05") });
    await executarTarefa({ taskId: t.taskId, config, ledger, signer });
    const segunda = await executarTarefa({ taskId: t.taskId, config, ledger, signer });
    expect(segunda).toMatchObject({ ignorada: true });
    expect(kms.state.signCalls).toBe(2); // só as duas compras da primeira execução
    expect(formatUsdc((await ledger.obter(t.taskId))!.gasto)).toBe("0.05");
  });
});
