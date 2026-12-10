/**
 * Viabilidade econômica de UM endpoint na Base Mainnet: POST /rede-expressa/cotacoes (0,03 USDC).
 * Uso: npx tsx scripts/viabilidade.ts
 * Tarifas conferidas em 10/12/2026 (fontes em docs/viabilidade.md). Uso de tokens MEDIDO na AWS.
 */

const H = {
  usdcUsd: 1.0,
  precoUSDC: 0.03,
  // ---- Seller ----
  cdpFranquia: 1000, // liquidações grátis/mês (CDP)
  cdpExcedente: 0.001, // US$ por liquidação acima da franquia (CDP)
  gasL2PorLiquidacao: 0.0001, // HIPÓTESE conservadora para gás on-chain na Base (pago à parte)
  lambdaReq: 0.2 / 1e6, // US$/requisição (Lambda, us-east-1)
  lambdaGbS: 0.0000166667, // US$/GB-s (taxa x86 publicada; conservadora para ARM)
  lambdaMemGb: 0.5,
  lambdaSeg: 0.3,
  invocacoesPorVenda: 2, // 402 + chamada paga
  apiGwReq: 1.0 / 1e6, // HTTP API, US$/requisição
  dadosFixo: 20, // HIPÓTESE: licença/manutenção dos dados das transportadoras, US$/mês
  dadosPorConsulta: 0.002, // HIPÓTESE: custo variável de dados por consulta
  logsFixo: 0.5, // HIPÓTESE: CloudWatch
  // ---- Buyer (por tarefa que compra este endpoint) ----
  // Perfil medido na tarefa "Compra útil" (b43466a1/3639cb28): 5 chamadas ao modelo
  tokensEntrada: 19786,
  tokensSaida: 839,
  usdPorMTokEntrada: 1.1, // Haiku 4.5 via perfil us. (fonte secundária; tabela: 1,00)
  usdPorMTokSaida: 5.5, // idem (tabela: 5,00)
  consultasPorTarefaUSDC: 0.05, // expressa 0,03 + pontualidade 0,02 (cenário compra útil)
  assinaturasPorTarefa: 2,
  kmsChaveMes: 1.0, // US$/chave/mês
  kmsPorAssinatura: 0.15 / 10000, // exemplo "ECC 256" da página do KMS; sem free tier p/ assimétricas
};

const volumes = [1000, 20000];

function seller(v: number) {
  const receita = v * H.precoUSDC * H.usdcUsd;
  const liquidacao = Math.max(0, v - H.cdpFranquia) * H.cdpExcedente + v * H.gasL2PorLiquidacao;
  const inv = v * H.invocacoesPorVenda;
  const aws = inv * (H.lambdaReq + H.lambdaGbS * H.lambdaMemGb * H.lambdaSeg) + inv * H.apiGwReq + H.logsFixo;
  const dados = H.dadosFixo + v * H.dadosPorConsulta;
  const custo = liquidacao + aws + dados;
  return { receita, liquidacao, aws, dados, custo, resultado: receita - custo, equilibrio: custo / v };
}

const inferenciaPorTarefa = (H.tokensEntrada / 1e6) * H.usdPorMTokEntrada + (H.tokensSaida / 1e6) * H.usdPorMTokSaida;

function buyer(v: number) {
  const consultas = v * H.consultasPorTarefaUSDC;
  const inferencia = v * inferenciaPorTarefa;
  const custodia = H.kmsChaveMes + v * H.assinaturasPorTarefa * H.kmsPorAssinatura;
  const total = consultas + inferencia + custodia;
  return { consultas, inferencia, custodia, total, porTarefa: total / v };
}

const f = (n: number) => n.toFixed(n !== 0 && Math.abs(n) < 0.1 ? 4 : 2);
console.log(`Inferência medida por tarefa: US$ ${inferenciaPorTarefa.toFixed(4)}`);
console.log("\n## Seller (US$/mês)\n| Volume | Receita | Liquidação (CDP + gás) | AWS | Dados | Custo total | Resultado | Preço de equilíbrio/consulta |\n|---|---|---|---|---|---|---|---|");
for (const v of volumes) {
  const s = seller(v);
  console.log(`| ${v} | ${f(s.receita)} | ${f(s.liquidacao)} | ${f(s.aws)} | ${f(s.dados)} | ${f(s.custo)} | ${f(s.resultado)} | ${f(s.equilibrio)} |`);
}
console.log("\n## Buyer (US$/mês, uma tarefa = 1 compra deste endpoint + 1 de pontualidade)\n| Tarefas | Consultas | Inferência | Custódia KMS | Total | Custo por tarefa |\n|---|---|---|---|---|---|");
for (const v of volumes) {
  const b = buyer(v);
  console.log(`| ${v} | ${f(b.consultas)} | ${f(b.inferencia)} | ${f(b.custodia)} | ${f(b.total)} | ${f(b.porTarefa)} |`);
}
const ex = (v: number) => v * 0.01 - (5 + v * 0.002 + Math.max(0, v - 1000) * 0.001);
console.log(`\nConferência do exemplo do enunciado: 100 vendas = ${f(ex(100))} · 10.000 vendas = ${f(ex(10000))}`);
