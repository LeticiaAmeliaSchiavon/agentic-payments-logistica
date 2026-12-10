import { describe, expect, it } from "vitest";
import { semCompraRepetida } from "../src/agent/sem-repeticao.js";
import { TOOLS } from "../src/agent/llm-agent.js";
import type { Ferramentas } from "../src/seller-tools.js";

describe("sem compra repetida", () => {
  it("pontualidade é comprada uma vez por rota, mesmo pedindo por transportadora", async () => {
    let chamadas = 0;
    const f = semCompraRepetida({
      consultarPontualidade: async () => {
        chamadas++;
        return { ok: true, pago: true, dados: { rota: "SP-RJ", periodo: { inicio: "", fim: "" }, resultados: [] } };
      },
    } as unknown as Ferramentas);
    await f.consultarPontualidade("SP", "RJ", "JaJa Express");
    await f.consultarPontualidade("sp", "rj", "Flecha Log");
    expect(chamadas).toBe(1);
  });

  it("um bloqueio também é reaproveitado (sem novo evento de bloqueio)", async () => {
    let chamadas = 0;
    const f = semCompraRepetida({
      consultarPontualidade: async () => {
        chamadas++;
        return { ok: false, bloqueado: true, motivo: "TETO_INSUFICIENTE" };
      },
    } as unknown as Ferramentas);
    const a = await f.consultarPontualidade("SP", "RJ");
    const b = await f.consultarPontualidade("SP", "RJ");
    expect(chamadas).toBe(1);
    expect(b).toEqual(a);
  });

  it("a ferramenta de pontualidade do LLM não aceita filtro por transportadora", () => {
    const spec = TOOLS.find((t) => t.toolSpec?.name === "consultar_pontualidade")!.toolSpec!;
    expect(JSON.stringify(spec.inputSchema)).not.toMatch(/transportadora/);
    expect(spec.description).toMatch(/TODAS as transportadoras/);
  });
});
