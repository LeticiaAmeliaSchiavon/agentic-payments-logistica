import type { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import type { BuyerConfig } from "./config.js";
import type { Ledger } from "./ledger.js";
import type { KmsSigner } from "./kms-signer.js";
import { criarFetchPagante } from "./payment-guard.js";
import { criarFerramentas, type ParametrosEnvio } from "./seller-tools.js";
import { decidirPorRegras } from "./agent/rules-agent.js";
import { executarAgenteLLM } from "./agent/llm-agent.js";
import { coletarDados, montarOpcoes } from "./agent/opcoes.js";
import { ferramentasAnotadas } from "./agent/anotacoes.js";
import { semCompraRepetida } from "./agent/sem-repeticao.js";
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

/** Contas de data feitas no backend e entregues ao modelo como fatos. */
export function fatosDoEnvio(p: { coleta?: string; prazo?: string } | undefined): string[] {
  if (!p?.coleta || !p?.prazo) return [];
  const horas = (Date.parse(p.prazo) - Date.parse(p.coleta)) / 3_600_000;
  if (!Number.isFinite(horas)) return [];
  return [
    `janela entre coleta e prazo = ${horas.toFixed(0)} horas (${(horas / 24).toFixed(1).replace(".", ",")} dias); ${horas >= 72 ? "a rede econômica pode chegar a tempo" : "menor que 72 horas: a rede econômica (3 a 5 dias) não chega a tempo"}.`,
  ];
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
  // Execução única: se a tarefa já saiu da fila (reentrega ou nova tentativa), não faz nada.
  if (!(await ledger.iniciar(taskId))) {
    console.warn(JSON.stringify({ evento: "TAREFA_JA_INICIADA", taskId, status: tarefa.status }));
    return { ignorada: true, status: tarefa.status };
  }
  await ledger.registrar(taskId, { tipo: "INFO", msg: `Início. Teto ${formatUsdc(tarefa.teto)} USDC, modo ${config.agentMode}` });

  try {
    const fp = criarFetchPagante({ config, ledger, taskId, signer });
    const { ferramentas, dados } = coletarDados(criarFerramentas(config.sellerBaseUrl, fp));
    const params = tarefa.parametros as { prazo?: string; toleranciaReais?: number } | undefined;
    const prazo = params?.prazo;
    let resultado: Record<string, unknown>;
    if (config.agentMode === "llm") {
      if (!deps.bedrock) throw new Error("Bedrock não configurado");
      const r = await executarAgenteLLM({
        bedrock: deps.bedrock,
        modelId: config.bedrockModelId,
        pedido: tarefa.parametros ? `${tarefa.pedido}\nParâmetros: ${JSON.stringify(tarefa.parametros)}` : tarefa.pedido,
        agora: new Date(),
        ferramentas: ferramentasAnotadas(semCompraRepetida(ferramentas), prazo, params?.toleranciaReais),
        fatos: fatosDoEnvio(tarefa.parametros as { coleta?: string; prazo?: string } | undefined),
      });
      resultado = { modo: "llm", ...r, opcoes: montarOpcoes(dados, prazo ?? r.decisao?.prazo, r.decisao?.transportadora) };
    } else {
      const d = await decidirPorRegras(validarParametros(tarefa.parametros), ferramentas);
      resultado = { modo: "rules", ...d, opcoes: montarOpcoes(dados, prazo, d.transportadora) };
    }
    const final = (await ledger.obter(taskId))!;
    const saida = { ...resultado, totalGastoUSDC: formatUsdc(final.gasto), tetoUSDC: formatUsdc(final.teto) };
    await ledger.atualizarStatus(taskId, "CONCLUIDA", saida);
    return saida;
  } catch (e) {
    await ledger.atualizarStatus(taskId, "FALHOU", { erro: (e as Error).message });
    throw e;
  }
}
