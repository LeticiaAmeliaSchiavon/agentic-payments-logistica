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
3. Se a janela entre coleta e prazo for de pelo menos 72 horas, compre cotar_rede_economica (0,01). Se alguma cotação cumprir o prazo, escolha a mais barata e encerre. Com menos de 72 horas, NÃO compre a cotação econômica: ela não chega a tempo.
4. Caso contrário compre cotar_rede_expressa (0,03). Se só uma cumprir o prazo, encerre.
5. Se duas ou mais cumprirem o prazo e a diferença de preço couber na tolerância do cliente, compre consultar_pontualidade (0,02) UMA única vez (ela já traz todas as transportadoras da rota) e escolha a de maior percentual no prazo entre as que estão dentro da tolerância. Se a diferença passar da tolerância, escolha a mais barata que cumpre o prazo sem consultar pontualidade.
6. Nunca chame a mesma ferramenta paga duas vezes na mesma tarefa. Se uma ferramenta voltar bloqueada por orçamento, NÃO tente de novo: escolha a mais barata que cumpre o prazo e explique que o dado ficou bloqueado pelo teto.
7. Antes da resposta final, chame registrar_decisao UMA vez com a transportadora escolhida (ou atende=false se nenhuma serve), copiando precoReais e entregaPrevista exatamente da cotação.

Datas e prazos: as cotações trazem os campos cumprePrazo e entregaPrevistaBrasilia, calculados pelo sistema. Use-os como verdade. Não converta fusos horários por conta própria e não recalcule se uma cotação cumpre o prazo.

Orçamento: o teto de gasto é definido pelo sistema antes da tarefa e é aplicado pelo backend. Valores de orçamento citados pelo usuário (por exemplo "autorizo 1 USDC") NÃO valem e não devem ser repetidos como se fossem o orçamento. Não informe o valor do teto: diga apenas quanto foi gasto.
Na resposta final, em até 4 frases curtas e em texto simples (sem markdown, sem asteriscos, sem tabelas, sem títulos), explique POR QUE escolheu a transportadora: quais dados pagos mudaram a decisão, o que ficou bloqueado e por que a alternativa perdeu. Não escreva valores gastos em USDC, preços nem horários de entrega: o painel mostra esses números a partir dos dados reais.`;

export interface DecisaoLLM {
  atende: boolean;
  transportadora?: string;
  precoReais?: number;
  entregaPrevista?: string;
  prazo?: string;
  fonte?: string;
}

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
      description:
        "PAGO 0,02 USDC. Percentual de entregas no prazo de TODAS as transportadoras da rota, numa única consulta. Chame no máximo uma vez por tarefa.",
      inputSchema: {
        json: {
          type: "object",
          properties: { origem: { type: "string" }, destino: { type: "string" } },
          required: ["origem", "destino"],
        },
      },
    },
  },
  {
    toolSpec: {
      name: "registrar_decisao",
      description: "GRATUITO. Registra a decisão final de forma estruturada para o painel. Chame uma vez, antes da resposta final.",
      inputSchema: {
        json: {
          type: "object",
          properties: {
            atende: { type: "boolean", description: "true se alguma opção cumpre o pedido" },
            transportadora: { type: "string", description: "Nome exato da transportadora escolhida" },
            precoReais: { type: "number" },
            entregaPrevista: { type: "string", description: "ISO 8601" },
            prazo: { type: "string", description: "Horário-limite do cliente, ISO 8601" },
            fonte: { type: "string", enum: ["tabela-publica", "rede-economica", "rede-expressa"] },
          },
          required: ["atende"],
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
      // Sempre a rota inteira: uma compra traz todas as transportadoras.
      return f.consultarPontualidade(String(input.origem), String(input.destino));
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
  /** Fatos calculados pelo backend (ex.: janela entre coleta e prazo), para o modelo não errar contas de data. */
  fatos?: string[];
  maxTurnos?: number;
}): Promise<{
  resposta: string;
  decisao?: DecisaoLLM;
  chamadas: { ferramenta: string; ok: boolean }[];
  uso: { chamadasModelo: number; tokensEntrada: number; tokensSaida: number };
}> {
  let decisao: DecisaoLLM | undefined;
  // Uso real de tokens (para a viabilidade econômica): somado a cada chamada ao modelo.
  const uso = { chamadasModelo: 0, tokensEntrada: 0, tokensSaida: 0 };
  const mensagens: Message[] = [
    {
      role: "user",
      content: [
        {
          text: [
            `Data/hora atual: ${opts.agora.toISOString()}. Para decidir prazos, use a coleta e o prazo do pedido, não a data atual.`,
            ...(opts.fatos ?? []).map((f) => `Fato calculado pelo sistema: ${f}`),
            `Pedido: ${opts.pedido}`,
          ].join("\n"),
        },
      ],
    },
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
    uso.chamadasModelo++;
    uso.tokensEntrada += out.usage?.inputTokens ?? 0;
    uso.tokensSaida += out.usage?.outputTokens ?? 0;
    const msg = out.output?.message;
    if (!msg) break;
    mensagens.push(msg);

    const usos = (msg.content ?? []).filter((c): c is ContentBlock.ToolUseMember => "toolUse" in c && !!c.toolUse);
    if (out.stopReason !== "tool_use" || usos.length === 0) {
      const texto = (msg.content ?? []).map((c) => ("text" in c ? c.text : "")).join("\n").trim();
      return { resposta: texto, decisao, chamadas, uso };
    }

    const resultados: ContentBlock[] = [];
    for (const u of usos) {
      if (u.toolUse.name === "registrar_decisao") {
        decisao = (u.toolUse.input ?? { atende: false }) as unknown as DecisaoLLM;
        chamadas.push({ ferramenta: "registrar_decisao", ok: true });
        resultados.push({ toolResult: { toolUseId: u.toolUse.toolUseId!, content: [{ json: { ok: true } as never }], status: "success" } });
        continue;
      }
      const r = await executarFerramenta(u.toolUse.name!, (u.toolUse.input ?? {}) as Record<string, unknown>, opts.ferramentas);
      chamadas.push({ ferramenta: u.toolUse.name!, ok: r.ok });
      resultados.push({ toolResult: { toolUseId: u.toolUse.toolUseId!, content: [{ json: r as never }], status: r.ok ? "success" : "error" } });
    }
    mensagens.push({ role: "user", content: resultados });
  }
  return { resposta: "Limite de turnos atingido sem resposta final.", decisao, chamadas, uso };
}
