import { PagamentoBloqueado } from "./payment-guard.js";

export interface ParametrosEnvio {
  origem: string;
  destino: string;
  pesoKg: number;
  volumeM3: number;
  /** Início da coleta (ISO 8601). */
  coleta: string;
  /** Horário-limite de entrega (ISO 8601). */
  prazo: string;
  /** Quanto o cliente aceita pagar a mais (R$) por uma transportadora com melhor histórico. */
  toleranciaReais?: number;
}

export type ResultadoFerramenta<T> =
  | { ok: true; pago: boolean; dados: T }
  | { ok: false; bloqueado: boolean; motivo: string };

/**
 * Ferramentas que o agente pode usar. Repare que nenhuma aceita teto, valor,
 * carteira ou taskId: isso tudo fica no backend (fetchPagante já vem amarrado à tarefa).
 */
export function criarFerramentas(baseUrl: string, fetchPagante: (u: string, i?: RequestInit) => Promise<Response>, fetchLivre: typeof fetch = fetch) {
  async function chamar<T>(pago: boolean, caminho: string, init?: RequestInit): Promise<ResultadoFerramenta<T>> {
    try {
      const r = await (pago ? fetchPagante : fetchLivre)(`${baseUrl}${caminho}`, init);
      if (r.status === 402) return { ok: false, bloqueado: true, motivo: "pagamento não aceito pelo seller (402)" };
      if (!r.ok) return { ok: false, bloqueado: false, motivo: `HTTP ${r.status}: ${await r.text()}` };
      return { ok: true, pago, dados: (await r.json()) as T };
    } catch (e) {
      if (e instanceof PagamentoBloqueado) return { ok: false, bloqueado: true, motivo: e.motivo };
      const msg = (e as Error).message;
      return { ok: false, bloqueado: /TETO_INSUFICIENTE|não permitid|divergente/.test(msg), motivo: msg };
    }
  }

  const post = (body: unknown): RequestInit => ({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  const corpo = (p: ParametrosEnvio) => ({
    origem: p.origem,
    destino: p.destino,
    pesoKg: p.pesoKg,
    volumeM3: p.volumeM3,
    coleta: p.coleta,
  });

  return {
    verCatalogo: () => chamar<Catalogo>(false, "/catalogo"),
    cotarEconomica: (p: ParametrosEnvio) => chamar<CotacaoEconomica>(true, "/rede-economica/cotacoes", post(corpo(p))),
    cotarExpressa: (p: ParametrosEnvio) => chamar<CotacaoExpressa>(true, "/rede-expressa/cotacoes", post(corpo(p))),
    consultarPontualidade: (origem: string, destino: string, transportadora?: string) => {
      const q = new URLSearchParams({ origem, destino, ...(transportadora ? { transportadora } : {}) });
      return chamar<Pontualidade>(true, `/historico/pontualidade?${q}`);
    },
  };
}

export type Ferramentas = ReturnType<typeof criarFerramentas>;

export interface Catalogo {
  ofertas: { rota: string; precoUSDC: string; cobertura: string; atualizacao: string; prazoTipicoDias?: string }[];
  tabelaPublicaEconomica: {
    rota: string;
    prazoMaximoGarantidoDias: number;
    faixas: { ateKgTaxavel: number; precoMaximoReais: number; transportadoras: string[] }[];
  }[];
}
export interface CotacaoEconomica {
  rota: string;
  pesoTaxavelKg: number;
  cotacoes: { transportadora: string; precoReais: number; prazoDias: number; entregaPrevista: string }[];
}
export interface CotacaoExpressa {
  rota: string;
  pesoTaxavelKg: number;
  cotacoes: { transportadora: string; precoReais: number; entregaPrevista: string; janelaColeta: { inicio: string; fim: string } }[];
}
export interface Pontualidade {
  rota: string;
  periodo: { inicio: string; fim: string };
  resultados: { transportadora: string; percentualNoPrazo: number; amostra: number }[];
}
