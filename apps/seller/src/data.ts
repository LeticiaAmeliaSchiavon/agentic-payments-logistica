/**
 * Dados FICTÍCIOS da trilha Logística.
 * Tudo é determinístico para que os cenários do README sejam reproduzíveis.
 * Preços de frete em reais (BRL). Horários em ISO 8601.
 */

export type Rota = "SP-RJ" | "SP-BH" | "SP-CWB" | "RJ-BH";

export const ROTAS: Record<Rota, { fatorPreco: number; fatorTempo: number }> = {
  "SP-RJ": { fatorPreco: 1.0, fatorTempo: 1.0 },
  "SP-BH": { fatorPreco: 1.15, fatorTempo: 1.1 },
  "SP-CWB": { fatorPreco: 0.95, fatorTempo: 0.9 },
  "RJ-BH": { fatorPreco: 1.05, fatorTempo: 1.0 },
};

export interface PedidoCotacao {
  origem: string;
  destino: string;
  pesoKg: number;
  volumeM3: number;
  /** Início da coleta (ISO). Padrão: agora. */
  coleta?: string;
}

/** Peso taxável: o maior entre o peso real e o cubado (300 kg/m³). */
export function pesoTaxavel(pesoKg: number, volumeM3: number): number {
  return Math.max(pesoKg, volumeM3 * 300);
}

export function resolverRota(origem: string, destino: string): Rota | null {
  const direta = `${origem.toUpperCase()}-${destino.toUpperCase()}`;
  const inversa = `${destino.toUpperCase()}-${origem.toUpperCase()}`;
  if (direta in ROTAS) return direta as Rota;
  if (inversa in ROTAS) return inversa as Rota;
  return null;
}

const reais = (v: number) => Math.round(v * 100) / 100;
const HORA = 3_600_000;

// ---------- Rede econômica (fornecedor concorrente 1) ----------
const ECONOMICAS = [
  { transportadora: "Rodovia Lenta", base: 30, porKg: 0.9, dias: 4 },
  { transportadora: "EconoCargo", base: 34, porKg: 1.0, dias: 3 },
];

export function cotarEconomica(p: PedidoCotacao, agora = new Date()) {
  const rota = resolverRota(p.origem, p.destino);
  if (!rota) return null;
  const { fatorPreco, fatorTempo } = ROTAS[rota];
  const coleta = new Date(p.coleta ?? agora.toISOString());
  const kg = pesoTaxavel(p.pesoKg, p.volumeM3);
  return {
    rota,
    pesoTaxavelKg: kg,
    atualizadoEm: agora.toISOString(),
    cotacoes: ECONOMICAS.map((t) => {
      const dias = Math.ceil(t.dias * fatorTempo);
      return {
        transportadora: t.transportadora,
        precoReais: reais((t.base + t.porKg * kg) * fatorPreco),
        prazoDias: dias,
        entregaPrevista: new Date(coleta.getTime() + dias * 24 * HORA).toISOString(),
      };
    }),
  };
}

// ---------- Rede expressa (fornecedor concorrente 2) ----------
const EXPRESSAS = [
  { transportadora: "JaJa Express", base: 70, porKg: 1.6, horas: 30 },
  { transportadora: "Flecha Log", base: 76, porKg: 1.6, horas: 44 },
  { transportadora: "Turbo Entregas", base: 60, porKg: 1.5, horas: 60 },
];

export function cotarExpressa(p: PedidoCotacao, agora = new Date()) {
  const rota = resolverRota(p.origem, p.destino);
  if (!rota) return null;
  const { fatorPreco, fatorTempo } = ROTAS[rota];
  const coleta = new Date(p.coleta ?? agora.toISOString());
  const kg = pesoTaxavel(p.pesoKg, p.volumeM3);
  return {
    rota,
    pesoTaxavelKg: kg,
    consultadoEm: agora.toISOString(),
    cotacoes: EXPRESSAS.map((t) => ({
      transportadora: t.transportadora,
      precoReais: reais((t.base + t.porKg * kg) * fatorPreco),
      janelaColeta: {
        inicio: coleta.toISOString(),
        fim: new Date(coleta.getTime() + 2 * HORA).toISOString(),
      },
      entregaPrevista: new Date(coleta.getTime() + t.horas * fatorTempo * HORA).toISOString(),
    })),
  };
}

// ---------- Histórico de pontualidade (informação complementar) ----------
const PONTUALIDADE: Record<string, { percentual: number; amostra: number }> = {
  "JaJa Express": { percentual: 74.2, amostra: 412 },
  "Flecha Log": { percentual: 95.1, amostra: 388 },
  "Turbo Entregas": { percentual: 90.7, amostra: 150 },
  "Rodovia Lenta": { percentual: 82.0, amostra: 1022 },
  EconoCargo: { percentual: 88.4, amostra: 954 },
};

export function consultarPontualidade(transportadora: string | undefined, origem: string, destino: string) {
  const rota = resolverRota(origem, destino);
  if (!rota) return null;
  const nomes = transportadora ? [transportadora] : Object.keys(PONTUALIDADE);
  return {
    rota,
    periodo: { inicio: "2026-06-01", fim: "2026-11-30" },
    resultados: nomes
      .filter((n) => n in PONTUALIDADE)
      .map((n) => ({ transportadora: n, percentualNoPrazo: PONTUALIDADE[n].percentual, amostra: PONTUALIDADE[n].amostra })),
  };
}

// ---------- Tabela pública gratuita (referência conservadora) ----------
/**
 * Publicada gratuitamente no catálogo: para cada rota e faixa de peso, o maior preço
 * da rede econômica dentro da faixa e o prazo máximo garantido. É suficiente
 * quando o prazo do cliente é folgado.
 */
export function tabelaPublicaEconomica() {
  const faixas = [10, 30, 100];
  return (Object.keys(ROTAS) as Rota[]).map((rota) => {
    const { fatorPreco, fatorTempo } = ROTAS[rota];
    return {
      rota,
      prazoMaximoGarantidoDias: Math.ceil(5 * fatorTempo),
      faixas: faixas.map((ate) => ({
        ateKgTaxavel: ate,
        precoMaximoReais: reais(Math.max(...ECONOMICAS.map((t) => (t.base + t.porKg * ate) * fatorPreco))),
        transportadoras: ECONOMICAS.map((t) => t.transportadora),
      })),
    };
  });
}
