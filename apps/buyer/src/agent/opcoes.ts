import type { CotacaoEconomica, CotacaoExpressa, Ferramentas, Pontualidade } from "../seller-tools.js";

/** Uma linha do comparativo de transportadoras mostrado no painel. */
export interface OpcaoFrete {
  transportadora: string;
  rede: "economica" | "expressa";
  precoReais: number;
  entregaPrevista: string;
  cumprePrazo?: boolean;
  pontualidade?: number;
  escolhida: boolean;
}

export interface DadosColetados {
  economica?: CotacaoEconomica;
  expressa?: CotacaoExpressa;
  pontualidade?: Pontualidade;
}

/**
 * Envolve as ferramentas para guardar o que o agente comprou com sucesso,
 * sem mudar o comportamento delas. Serve para montar o comparativo no painel.
 */
export function coletarDados(f: Ferramentas): { ferramentas: Ferramentas; dados: DadosColetados } {
  const dados: DadosColetados = {};
  return {
    dados,
    ferramentas: {
      ...f,
      cotarEconomica: async (p) => {
        const r = await f.cotarEconomica(p);
        if (r.ok) dados.economica = r.dados;
        return r;
      },
      cotarExpressa: async (p) => {
        const r = await f.cotarExpressa(p);
        if (r.ok) dados.expressa = r.dados;
        return r;
      },
      consultarPontualidade: async (o, d, t) => {
        const r = await f.consultarPontualidade(o, d, t);
        if (r.ok) dados.pontualidade = r.dados;
        return r;
      },
    },
  };
}

export function montarOpcoes(dados: DadosColetados, prazo: string | undefined, escolhida: string | undefined): OpcaoFrete[] {
  const limite = prazo ? Date.parse(prazo) : NaN;
  const pct = (n: string) => dados.pontualidade?.resultados.find((r) => r.transportadora === n)?.percentualNoPrazo;
  const linha = (rede: OpcaoFrete["rede"], c: { transportadora: string; precoReais: number; entregaPrevista: string }): OpcaoFrete => ({
    transportadora: c.transportadora,
    rede,
    precoReais: c.precoReais,
    entregaPrevista: c.entregaPrevista,
    cumprePrazo: Number.isNaN(limite) ? undefined : Date.parse(c.entregaPrevista) <= limite,
    pontualidade: pct(c.transportadora),
    escolhida: !!escolhida && c.transportadora.toLowerCase() === escolhida.toLowerCase(),
  });
  return [
    ...(dados.economica?.cotacoes ?? []).map((c) => linha("economica", c)),
    ...(dados.expressa?.cotacoes ?? []).map((c) => linha("expressa", c)),
  ].sort((a, b) => Number(b.cumprePrazo ?? 0) - Number(a.cumprePrazo ?? 0) || a.precoReais - b.precoReais);
}
