/**
 * Viabilidade econômica de UM endpoint na Base Mainnet: POST /rede-expressa/cotacoes.
 * Uso: npx tsx scripts/viabilidade.ts
 *
 * TODAS as tarifas abaixo são hipóteses com fonte indicada. Confira as páginas
 * na data da entrega e atualize os números (registre a data em docs/viabilidade.md).
 */

const H = {
  usdcUsd: 1.0, // 1 USDC = US$ 1
  precoUSDC: 0.03, // preço por consulta
  // ---- Seller ----
  cdpFranquia: 1000, // liquidações grátis/mês (enunciado, ref. 04/12/2026)
  cdpExcedente: 0.001, // US$ por liquidação acima da franquia
  lambdaReq: 0.2 / 1e6, // US$/requisição (aws.amazon.com/lambda/pricing)
  lambdaGbS: 0.0000133334, // US$/GB-s ARM, us-east-1
  lambdaMemGb: 0.5,
  lambdaSeg: 0.3, // duração média estimada
  invocacoesPorVenda: 2, // 402 + chamada paga
  apiGwReq: 1.0 / 1e6, // HTTP API, US$/requisição (aws.amazon.com/api-gateway/pricing)
  dadosFixo: 20, // licença/manutenção de dados fictícia, US$/mês
  dadosPorConsulta: 0.002, // custo variável de dados, US$/consulta (hipótese)
  logsFixo: 0.5, // CloudWatch, US$/mês (hipótese)
  // ---- Buyer (por consulta comprada) ----
  tokensEntrada: 6000, // por tarefa
  tokensSaida: 600,
  usdPorMTokEntrada: 1.0, // Bedrock, modelo pequeno (aws.amazon.com/bedrock/pricing)
  usdPorMTokSaida: 5.0,
  kmsChaveMes: 1.0, // US$/chave/mês (aws.amazon.com/kms/pricing)
  kmsPorAssinatura: 0.15 / 10000, // requisições assimétricas (hipótese: conferir)
};

const volumes = [1000, 20000];

function seller(v: number) {
  const receita = v * H.precoUSDC * H.usdcUsd;
  const liquidacao = Math.max(0, v - H.cdpFranquia) * H.cdpExcedente;
  const inv = v * H.invocacoesPorVenda;
  const aws = inv * (H.lambdaReq + H.lambdaGbS * H.lambdaMemGb * H.lambdaSeg) + inv * H.apiGwReq + H.logsFixo;
  const dados = H.dadosFixo + v * H.dadosPorConsulta;
  const custo = liquidacao + aws + dados;
  return { receita, liquidacao, aws, dados, custo, resultado: receita - custo, equilibrio: custo / v };
}

function buyer(v: number) {
  const consultas = v * H.precoUSDC;
  const inferencia = v * ((H.tokensEntrada / 1e6) * H.usdPorMTokEntrada + (H.tokensSaida / 1e6) * H.usdPorMTokSaida);
  const custodia = H.kmsChaveMes + v * H.kmsPorAssinatura;
  const total = consultas + inferencia + custodia;
  return { consultas, inferencia, custodia, total, porConsulta: total / v };
}

const f = (n: number) => n.toFixed(n !== 0 && Math.abs(n) < 0.1 ? 4 : 2);
console.log("## Seller (US$/mês)\n| Volume | Receita | Liquidação CDP | AWS | Dados | Custo total | Resultado | Preço de equilíbrio/consulta |\n|---|---|---|---|---|---|---|---|");
for (const v of volumes) {
  const s = seller(v);
  console.log(`| ${v} | ${f(s.receita)} | ${f(s.liquidacao)} | ${f(s.aws)} | ${f(s.dados)} | ${f(s.custo)} | ${f(s.resultado)} | ${f(s.equilibrio)} |`);
}
console.log("\n## Buyer (US$/mês)\n| Volume | Consultas | Inferência | Custódia KMS | Total | Custo por consulta |\n|---|---|---|---|---|---|");
for (const v of volumes) {
  const b = buyer(v);
  console.log(`| ${v} | ${f(b.consultas)} | ${f(b.inferencia)} | ${f(b.custodia)} | ${f(b.total)} | ${f(b.porConsulta)} |`);
}
// Conferência com o exemplo do enunciado: preço 0,01, US$ 5 fixos, US$ 0,002 variável
const ex = (v: number) => v * 0.01 - (5 + v * 0.002 + Math.max(0, v - 1000) * 0.001);
console.log(`\nConferência do exemplo do enunciado: 100 vendas = ${f(ex(100))} · 10.000 vendas = ${f(ex(10000))}`);
