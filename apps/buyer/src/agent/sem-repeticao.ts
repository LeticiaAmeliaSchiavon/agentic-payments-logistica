import type { Ferramentas } from "../seller-tools.js";

/**
 * Evita pagar duas vezes pelo mesmo dado na mesma tarefa: a primeira resposta de
 * cada consulta paga (inclusive um bloqueio) é reaproveitada se o agente repetir a
 * chamada com os mesmos argumentos. A pontualidade é sempre da rota inteira.
 */
export function semCompraRepetida(f: Ferramentas): Ferramentas {
  const cache = new Map<string, Promise<unknown>>();
  const uma = <A extends unknown[], R>(nome: string, fn: (...a: A) => Promise<R>, chave: (...a: A) => unknown) =>
    (...a: A): Promise<R> => {
      const k = `${nome}:${JSON.stringify(chave(...a))}`;
      if (!cache.has(k)) cache.set(k, fn(...a));
      return cache.get(k) as Promise<R>;
    };
  const envio = (p: { origem: string; destino: string; pesoKg: number; volumeM3: number; coleta: string }) => [
    p.origem?.toUpperCase(),
    p.destino?.toUpperCase(),
    p.pesoKg,
    p.volumeM3,
    p.coleta,
  ];
  return {
    ...f,
    cotarEconomica: uma("eco", f.cotarEconomica, envio),
    cotarExpressa: uma("exp", f.cotarExpressa, envio),
    consultarPontualidade: uma(
      "pont",
      (o: string, d: string) => f.consultarPontualidade(o, d),
      (o: string, d: string) => [o.toUpperCase(), d.toUpperCase()],
    ),
  };
}
