import type { Ferramentas, ParametrosEnvio } from "../seller-tools.js";

/**
 * Agente determinístico (modo "rules"). Implementa a mesma política descrita no
 * prompt do agente LLM. Serve para: cenários reproduzíveis, cálculo de KPI e
 * fallback quando o Bedrock não está disponível.
 *
 * Política de compra:
 *  1. Lê o catálogo gratuito.
 *  2. Prazo >= prazo máximo garantido da tabela pública -> responde de graça.
 *  3. Prazo >= 3 dias -> compra a rede econômica (0,01). Se alguma cumprir, encerra.
 *  4. Senão compra a rede expressa (0,03).
 *     - 0 cumpre: informa. 1 cumpre: encerra.
 *     - 2+ cumprem e a diferença cabe na tolerância: compra pontualidade (0,02).
 */

export interface Decisao {
  atende: boolean;
  transportadora?: string;
  precoReais?: number;
  entregaPrevista?: string;
  fonte: "tabela-publica" | "rede-economica" | "rede-expressa";
  justificativa: string[];
  dadosPagos: string[];
  bloqueios: string[];
}

const HORA = 3_600_000;
const pesoTaxavel = (p: ParametrosEnvio) => Math.max(p.pesoKg, p.volumeM3 * 300);
const brl = (v: number) => `R$ ${v.toFixed(2).replace(".", ",")}`;

export async function decidirPorRegras(p: ParametrosEnvio, f: Ferramentas): Promise<Decisao> {
  const just: string[] = [];
  const pagos: string[] = [];
  const bloqueios: string[] = [];
  const limite = Date.parse(p.prazo);
  const horas = (limite - Date.parse(p.coleta)) / HORA;
  const tolerancia = p.toleranciaReais ?? 0;
  const rotaKey = [`${p.origem}-${p.destino}`, `${p.destino}-${p.origem}`].map((s) => s.toUpperCase());

  // 1. Catálogo gratuito
  const cat = await f.verCatalogo();
  if (!cat.ok) throw new Error(`catálogo indisponível: ${cat.motivo}`);
  const tabela = cat.dados.tabelaPublicaEconomica.find((t) => rotaKey.includes(t.rota));
  if (!tabela) return { atende: false, fonte: "tabela-publica", justificativa: ["Rota não coberta pelo seller."], dadosPagos: [], bloqueios };

  // 2. Dados gratuitos suficientes?
  const faixa = tabela.faixas.find((x) => x.ateKgTaxavel >= pesoTaxavel(p));
  if (faixa && horas >= tabela.prazoMaximoGarantidoDias * 24) {
    just.push(
      `Prazo de ${(horas / 24).toFixed(1)} dias >= prazo máximo garantido da rede econômica (${tabela.prazoMaximoGarantidoDias} dias).`,
      `Tabela pública: até ${faixa.ateKgTaxavel} kg custa no máximo ${brl(faixa.precoMaximoReais)}. Não compensa pagar por cotação.`,
    );
    return {
      atende: true,
      transportadora: `Rede econômica (${faixa.transportadoras.join(" ou ")})`,
      precoReais: faixa.precoMaximoReais,
      fonte: "tabela-publica",
      justificativa: just,
      dadosPagos: pagos,
      bloqueios,
    };
  }

  // 3. Rede econômica, se o prazo permitir
  if (horas >= 72) {
    const eco = await f.cotarEconomica(p);
    if (eco.ok) {
      pagos.push("rede-economica (0,01)");
      const ok = eco.dados.cotacoes.filter((c) => Date.parse(c.entregaPrevista) <= limite).sort((a, b) => a.precoReais - b.precoReais);
      if (ok.length) {
        just.push(`Rede econômica: ${ok[0].transportadora} entrega a tempo por ${brl(ok[0].precoReais)}.`);
        return { atende: true, ...ok[0], fonte: "rede-economica", justificativa: just, dadosPagos: pagos, bloqueios };
      }
      just.push("Nenhuma cotação econômica cumpre o prazo; seguindo para a rede expressa.");
    } else {
      bloqueios.push(`rede-economica: ${eco.motivo}`);
    }
  } else {
    just.push(`Prazo de ${horas.toFixed(0)} h é menor que o mínimo da rede econômica (3 dias): não compro essa cotação.`);
  }

  // 4. Rede expressa
  const exp = await f.cotarExpressa(p);
  if (!exp.ok) {
    bloqueios.push(`rede-expressa: ${exp.motivo}`);
    return { atende: false, fonte: "rede-expressa", justificativa: [...just, "Sem cotação expressa, não consigo garantir o prazo."], dadosPagos: pagos, bloqueios };
  }
  pagos.push("rede-expressa (0,03)");
  const cumprem = exp.dados.cotacoes.filter((c) => Date.parse(c.entregaPrevista) <= limite).sort((a, b) => a.precoReais - b.precoReais);
  const naoCumprem = exp.dados.cotacoes.filter((c) => !cumprem.includes(c));
  for (const c of naoCumprem) just.push(`${c.transportadora} (${brl(c.precoReais)}) entrega ${c.entregaPrevista}: perde o prazo.`);

  if (cumprem.length === 0) return { atende: false, fonte: "rede-expressa", justificativa: [...just, "Nenhuma transportadora cumpre o prazo."], dadosPagos: pagos, bloqueios };
  const maisBarata = cumprem[0];
  const dentroTolerancia = cumprem.filter((c) => c.precoReais - maisBarata.precoReais <= tolerancia);

  if (cumprem.length === 1 || dentroTolerancia.length === 1) {
    just.push(
      cumprem.length === 1
        ? `Só ${maisBarata.transportadora} cumpre o prazo: encerro sem consultar pontualidade.`
        : `Diferença de preço acima da tolerância (${brl(tolerancia)}): escolho a mais barata sem consultar pontualidade.`,
    );
    return { atende: true, ...maisBarata, fonte: "rede-expressa", justificativa: just, dadosPagos: pagos, bloqueios };
  }

  // 2+ cumprem e diferença dentro da tolerância: pontualidade ajuda a decidir
  just.push(
    `${dentroTolerancia.length} transportadoras cumprem o prazo com diferença dentro de ${brl(tolerancia)}: consultar pontualidade ajuda a escolher.`,
  );
  const pont = await f.consultarPontualidade(p.origem, p.destino);
  if (!pont.ok) {
    bloqueios.push(`pontualidade: ${pont.motivo}`);
    just.push(`Consulta de pontualidade bloqueada (${pont.motivo}). Escolho a mais barata que cumpre o prazo.`);
    return { atende: true, ...maisBarata, fonte: "rede-expressa", justificativa: just, dadosPagos: pagos, bloqueios };
  }
  pagos.push("pontualidade (0,02)");
  const pct = (n: string) => pont.dados.resultados.find((r) => r.transportadora === n)?.percentualNoPrazo ?? 0;
  const melhor = [...dentroTolerancia].sort((a, b) => pct(b.transportadora) - pct(a.transportadora) || a.precoReais - b.precoReais)[0];
  for (const c of dentroTolerancia) just.push(`${c.transportadora}: ${brl(c.precoReais)}, ${pct(c.transportadora)}% no prazo.`);
  if (melhor !== maisBarata)
    just.push(`O histórico pago mudou a escolha: ${melhor.transportadora} custa ${brl(melhor.precoReais - maisBarata.precoReais)} a mais, dentro da tolerância.`);
  return { atende: true, ...melhor, fonte: "rede-expressa", justificativa: just, dadosPagos: pagos, bloqueios };
}
