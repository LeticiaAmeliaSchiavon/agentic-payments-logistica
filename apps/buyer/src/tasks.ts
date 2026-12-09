import type { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import type { BuyerConfig } from "./config.js";
import type { Ledger } from "./ledger.js";
import type { KmsSigner } from "./kms-signer.js";
import { criarFetchPagante } from "./payment-guard.js";
import { criarFerramentas, type ParametrosEnvio } from "./seller-tools.js";
import { decidirPorRegras } from "./agent/rules-agent.js";
import { executarAgenteLLM } from "./agent/llm-agent.js";
import { formatUsdc, parseUsdc } from "./money.js";

export class ErroValidacao extends Error {}

/**
 * Resolve o teto da tarefa. Vem SOMENTE de: campo "teto" da requisição autenticada
 * (Opções avançadas) ou flag --teto da CLI. Nunca do texto do pedido.
 */
export function resolverTeto(teto: unknown, config: BuyerConfig): number {
  if (teto === undefined || teto === null || teto === "") return config.tetoPadrao;
  if (typeof teto !== "string") throw new ErroValidacao('teto deve ser string decimal, ex.: "0.05"');
  let v: number;
  try {
    v = parseUsdc(teto);
  } catch {
    throw new ErroValidacao("teto inválido");
  }
  if (v > config.tetoMaximo) throw new ErroValidacao(`teto acima do máximo permitido (${formatUsdc(config.tetoMaximo)})`);
  return v;
}

export function validarParametros(p: unknown): ParametrosEnvio {
  const x = p as Partial<ParametrosEnvio>;
  if (!x || typeof x !== "object") throw new ErroValidacao("parametros ausentes");
  for (const k of ["origem", "destino", "coleta", "prazo"] as const)
    if (typeof x[k] !== "string") throw new ErroValidacao(`parametros.${k} obrigatório`);
  for (const k of ["pesoKg", "volumeM3"] as const) if (typeof x[k] !== "number") throw new ErroValidacao(`parametros.${k} numérico`);
  if (Number.isNaN(Date.parse(x.coleta!)) || Number.isNaN(Date.parse(x.prazo!))) throw new ErroValidacao("datas ISO inválidas");
  return x as ParametrosEnvio;
}

export async function executarTarefa(deps: {
  taskId: string;
  config: BuyerConfig;
  ledger: Ledger;
  signer: KmsSigner;
  bedrock?: Pick<BedrockRuntimeClient, "send">;
}) {
  const { taskId, config, ledger, signer } = deps;
  const tarefa = await ledger.obter(taskId);
  if (!tarefa) throw new Error("tarefa não encontrada");
  await ledger.atualizarStatus(taskId, "EXECUTANDO");
  await ledger.registrar(taskId, { tipo: "INFO", msg: `Início. Teto ${formatUsdc(tarefa.teto)} USDC, modo ${config.agentMode}` });

  try {
    const fp = criarFetchPagante({ config, ledger, taskId, signer });
    const ferramentas = criarFerramentas(config.sellerBaseUrl, fp);
    let resultado: unknown;
    if (config.agentMode === "llm") {
      if (!deps.bedrock) throw new Error("Bedrock não configurado");
      resultado = await executarAgenteLLM({
        bedrock: deps.bedrock,
        modelId: config.bedrockModelId,
        pedido: tarefa.parametros ? `${tarefa.pedido}\nParâmetros: ${JSON.stringify(tarefa.parametros)}` : tarefa.pedido,
        agora: new Date(),
        ferramentas,
      });
    } else {
      resultado = await decidirPorRegras(validarParametros(tarefa.parametros), ferramentas);
    }
    const final = (await ledger.obter(taskId))!;
    const saida = { ...((resultado as object) ?? {}), totalGastoUSDC: formatUsdc(final.gasto), tetoUSDC: formatUsdc(final.teto) };
    await ledger.atualizarStatus(taskId, "CONCLUIDA", saida);
    return saida;
  } catch (e) {
    await ledger.atualizarStatus(taskId, "FALHOU", { erro: (e as Error).message });
    throw e;
  }
}
