import type { Ferramentas } from "../seller-tools.js";

/**
 * Anotações determinísticas sobre as cotações, entregues ao modelo junto com os dados.
 * O seller devolve horários em UTC; o modelo errava a conversão para Brasília e
 * concluía que uma transportadora perdia o prazo. Aqui o backend converte o horário
 * e calcula se cada cotação cumpre o prazo do cliente. A decisão continua com o modelo.
 */
const fmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
export const horarioBrasilia = (iso: string) => `${fmt.format(new Date(iso)).replace(".", "")} (horário de Brasília)`;
const brl = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;

interface CotacaoBase {
  transportadora: string;
  precoReais: number;
  entregaPrevista: string;
}

export function anotarCotacoes<T extends CotacaoBase>(cotacoes: T[], prazo?: string, tolerancia?: number) {
  const limite = prazo ? Date.parse(prazo) : NaN;
  const anotadas = cotacoes.map((c) => ({
    ...c,
    entregaPrevistaBrasilia: horarioBrasilia(c.entregaPrevista),
    ...(Number.isNaN(limite) ? {} : { cumprePrazo: Date.parse(c.entregaPrevista) <= limite }),
  }));
  if (Number.isNaN(limite)) return { cotacoes: anotadas };
  const cumprem = anotadas.filter((c) => c.cumprePrazo).sort((a, b) => a.precoReais - b.precoReais);
  const partes = [`${cumprem.length} de ${anotadas.length} cotações cumprem o prazo (${horarioBrasilia(prazo!)}).`];
  if (cumprem.length >= 1) partes.push(`A mais barata que cumpre é ${cumprem[0].transportadora} (${brl(cumprem[0].precoReais)}).`);
  if (cumprem.length >= 2) {
    const dif = cumprem[1].precoReais - cumprem[0].precoReais;
    partes.push(
      `A segunda é ${cumprem[1].transportadora} (${brl(cumprem[1].precoReais)}), diferença de ${brl(dif)}` +
        (tolerancia !== undefined ? `; tolerância do cliente: ${brl(tolerancia)} (${dif <= tolerancia ? "dentro" : "acima"} da tolerância).` : "."),
    );
  }
  return { cotacoes: anotadas, resumo: partes.join(" ") };
}

/** Envolve as ferramentas de cotação para devolver os dados já anotados ao modelo. */
export function ferramentasAnotadas(f: Ferramentas, prazo?: string, tolerancia?: number): Ferramentas {
  return {
    ...f,
    cotarEconomica: async (p) => {
      const r = await f.cotarEconomica(p);
      return r.ok ? { ...r, dados: { ...r.dados, ...anotarCotacoes(r.dados.cotacoes, prazo, tolerancia) } } : r;
    },
    cotarExpressa: async (p) => {
      const r = await f.cotarExpressa(p);
      return r.ok ? { ...r, dados: { ...r.dados, ...anotarCotacoes(r.dados.cotacoes, prazo, tolerancia) } } : r;
    },
  };
}
