import { describe, expect, it } from "vitest";
import { anotarCotacoes, horarioBrasilia } from "../src/agent/anotacoes.js";
import { SYSTEM_PROMPT } from "../src/agent/llm-agent.js";

// Cotações reais do cenário "Compra útil" (horários do seller em UTC)
const cotacoes = [
  { transportadora: "JaJa Express", precoReais: 78, entregaPrevista: "2026-12-10T23:00:00.000Z" },
  { transportadora: "Flecha Log", precoReais: 84, entregaPrevista: "2026-12-11T13:00:00.000Z" },
  { transportadora: "Turbo Entregas", precoReais: 67.5, entregaPrevista: "2026-12-12T05:00:00.000Z" },
];
const PRAZO = "2026-12-11T12:00:00-03:00";

describe("anotações para o modelo", () => {
  it("converte UTC para Brasília (13:00Z = 10:00 BRT)", () => {
    expect(horarioBrasilia("2026-12-11T13:00:00.000Z")).toMatch(/11\/12.*10:00.*Brasília/);
  });

  it("marca quem cumpre o prazo: Flecha Log entrega 10h, antes das 12h", () => {
    const { cotacoes: a, resumo } = anotarCotacoes(cotacoes, PRAZO, 10);
    expect(a.map((c) => [c.transportadora, c.cumprePrazo])).toEqual([
      ["JaJa Express", true],
      ["Flecha Log", true],
      ["Turbo Entregas", false],
    ]);
    expect(resumo).toMatch(/2 de 3 cotações cumprem o prazo/);
    expect(resumo).toMatch(/diferença de R\$ 6,00; tolerância do cliente: R\$ 10,00 \(dentro da tolerância\)/);
  });

  it("tolerância de R$ 5 fica acima", () => {
    expect(anotarCotacoes(cotacoes, PRAZO, 5).resumo).toMatch(/acima da tolerância/);
  });

  it("o prompt manda ignorar orçamento citado pelo usuário e usar os campos calculados", () => {
    expect(SYSTEM_PROMPT).toMatch(/NÃO valem/);
    expect(SYSTEM_PROMPT).toMatch(/cumprePrazo e entregaPrevistaBrasilia/);
    expect(SYSTEM_PROMPT).toMatch(/Não escreva valores gastos em USDC, preços nem horários/);
  });
});
