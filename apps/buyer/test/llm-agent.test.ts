import { describe, expect, it } from "vitest";
import { executarAgenteLLM } from "../src/agent/llm-agent.js";
import type { Ferramentas } from "../src/seller-tools.js";

describe("agente LLM (Bedrock simulado)", () => {
  it("executa tool use e devolve bloqueio ao modelo sem nova tentativa", async () => {
    const roteiro = [
      { stopReason: "tool_use", output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "1", name: "consultar_pontualidade", input: { origem: "SP", destino: "RJ" } } }] } } },
      { stopReason: "end_turn", output: { message: { role: "assistant", content: [{ text: "Escolho JaJa Express; pontualidade bloqueada pelo teto." }] } } },
    ];
    const enviados: any[] = [];
    const bedrock = { send: async (c: any) => { enviados.push(c.input); return roteiro.shift(); } };
    const ferramentas = {
      consultarPontualidade: async () => ({ ok: false, bloqueado: true, motivo: "TETO_INSUFICIENTE" }),
    } as unknown as Ferramentas;
    const r = await executarAgenteLLM({ bedrock: bedrock as never, modelId: "m", pedido: "p", agora: new Date(), ferramentas });
    expect(r.resposta).toMatch(/JaJa/);
    expect(r.chamadas).toEqual([{ ferramenta: "consultar_pontualidade", ok: false }]);
    const ultimo = enviados[1].messages.flatMap((m: any) => m.content).find((c: any) => c.toolResult).toolResult;
    expect(ultimo.status).toBe("error");
    // nenhuma ferramenta aceita teto, valor ou carteira como parâmetro
    expect(JSON.stringify(enviados[0].toolConfig)).not.toMatch(/"(teto|valor|amount|payTo|taskId)"/);
  });
});
