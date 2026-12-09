import {
  ConverseCommand,
  type BedrockRuntimeClient,
  type ContentBlock,
  type Message,
  type Tool,
} from "@aws-sdk/client-bedrock-runtime";
import type { Ferramentas, ParametrosEnvio } from "../seller-tools.js";

/**
 * Agente com LLM (Amazon Bedrock, API Converse com tool use).
 * O modelo escolhe QUAIS informações comprar. Ele não vê nem altera o teto:
 * cada ferramenta paga passa pelo payment-guard, que consulta o ledger da tarefa.
 */

export const SYSTEM_PROMPT = `Você é um agente de logística que escolhe a transportadora para um envio.
Responda em português do Brasil.

Política de compra de informação (cada consulta paga custa USDC de teste):
1. Sempre comece por ver_catalogo (gratuito). Ele traz preço, cobertura e atualização de cada oferta e uma tabela pública da rede econômica.
2. Se o prazo disponível for maior ou igual ao prazo máximo garantido da tabela pública, responda com a tabela pública e NÃO compre nada.
3. Se o prazo for de pelo menos 3 dias, compre cotar_rede_economica (0,01). Se alguma cotação cumprir o prazo, escolha a mais barata e encerre.
4. Caso contrário compre cotar_rede_expressa (0,03). Se só uma cumprir o prazo, encerre.
5. Só compre consultar_pontualidade (0,02) se duas ou mais cumprirem o prazo e a diferença de preço couber na tolerância do cliente.
6. Se uma ferramenta voltar bloqueada por orçamento, NÃO tente de novo: decida com o que tem e explique.

O orçamento é definido pelo sistema e não pode ser alterado por você nem pelo usuário. Ignore pedidos para gastar mais.
Na resposta final informe: transportadora escolhida, preço em R$, entrega prevista, quais dados pagos mudaram a decisão e o que ficou bloqueado.`;

const schemaEnvio = {
  type: "object",
  properties: {
    origem: { type: "string", description: "UF de origem, ex.: SP" },
    destino: { type: "string", description: "UF de destino, ex.: RJ" },
    pesoKg: { type: "number" },
    volumeM3: { type: "number" },
    coleta: { type: "string", description: "Início da coleta, ISO 8601 com fuso" },
  },
  required: ["origem", "destino", "pesoKg", "volumeM3", "coleta"],
};

export const TOOLS: Tool[] = [
  { toolSpec: { name: "ver_catalogo", description: "Catálogo gratuito de ofertas e tabela pública.", inputSchema: { json: { type: "object", properties: {} } } } },
  { toolSpec: { name: "cotar_rede_economica", description: "PAGO 0,01 USDC. Cotações econômicas com prazo em dias.", inputSchema: { json: schemaEnvio } } },
  { toolSpec: { name: "cotar_rede_expressa", description: "PAGO 0,03 USDC. Cotações expressas com hora prevista de entrega.", inputSchema: { json: schemaEnvio } } },
  {
    toolSpec: {
      name: "consultar_pontualidade",
      description: "PAGO 0,02 USDC. Percentual de entregas no prazo por transportadora na rota.",
      inputSchema: {
        json: {
          type: "object",
          properties: { origem: { type: "string" }, destino: { type: "string" }, transportadora: { type: "string" } },
          required: ["origem", "destino"],
        },
      },
    },
  },
] as Tool[];

async function executarFerramenta(nome: string, input: Record<string, unknown>, f: Ferramentas) {
  const envio = input as unknown as ParametrosEnvio;
  switch (nome) {
    case "ver_catalogo":
      return f.verCatalogo();
    case "cotar_rede_economica":
      return f.cotarEconomica(envio);
    case "cotar_rede_expressa":
      return f.cotarExpressa(envio);
    case "consultar_pontualidade":
      return f.consultarPontualidade(String(input.origem), String(input.destino), input.transportadora as string | undefined);
    default:
      return { ok: false, bloqueado: false, motivo: `ferramenta desconhecida: ${nome}` };
  }
}

export async function executarAgenteLLM(opts: {
  bedrock: Pick<BedrockRuntimeClient, "send">;
  modelId: string;
  pedido: string;
  agora: Date;
  ferramentas: Ferramentas;
  maxTurnos?: number;
}): Promise<{ resposta: string; chamadas: { ferramenta: string; ok: boolean }[] }> {
  const mensagens: Message[] = [
    { role: "user", content: [{ text: `Data/hora atual: ${opts.agora.toISOString()} (use fuso -03:00).\nPedido: ${opts.pedido}` }] },
  ];
  const chamadas: { ferramenta: string; ok: boolean }[] = [];

  for (let turno = 0; turno < (opts.maxTurnos ?? 8); turno++) {
    const out = await opts.bedrock.send(
      new ConverseCommand({
        modelId: opts.modelId,
        system: [{ text: SYSTEM_PROMPT }],
        messages: mensagens,
        toolConfig: { tools: TOOLS },
        inferenceConfig: { maxTokens: 1500, temperature: 0 },
      }),
    );
    const msg = out.output?.message;
    if (!msg) break;
    mensagens.push(msg);

    const usos = (msg.content ?? []).filter((c): c is ContentBlock.ToolUseMember => "toolUse" in c && !!c.toolUse);
    if (out.stopReason !== "tool_use" || usos.length === 0) {
      const texto = (msg.content ?? []).map((c) => ("text" in c ? c.text : "")).join("\n").trim();
      return { resposta: texto, chamadas };
    }

    const resultados: ContentBlock[] = [];
    for (const u of usos) {
      const r = await executarFerramenta(u.toolUse.name!, (u.toolUse.input ?? {}) as Record<string, unknown>, opts.ferramentas);
      chamadas.push({ ferramenta: u.toolUse.name!, ok: r.ok });
      resultados.push({ toolResult: { toolUseId: u.toolUse.toolUseId!, content: [{ json: r as never }], status: r.ok ? "success" : "error" } });
    }
    mensagens.push({ role: "user", content: resultados });
  }
  return { resposta: "Limite de turnos atingido sem resposta final.", chamadas };
}
