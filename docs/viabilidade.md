# Viabilidade econômica · `POST /rede-expressa/cotacoes` na Base Mainnet

Simulação de **um endpoint** a **0,03 USDC** por consulta, região **us-east-1**, 1 USDC = US$ 1, facilitador **CDP** e dois volumes mensais: **1.000** e **20.000** consultas. As compras da demo aconteceram na Base Sepolia; esta é a projeção para mainnet.

Recalcule com `npx tsx scripts/viabilidade.ts`. Tarifas conferidas em **10/12/2026**. O uso de tokens foi **medido** na AWS.

## Fontes e hipóteses

| Item | Valor usado | Fonte / status |
|---|---|---|
| Facilitador CDP | 1.000 transações grátis/mês, depois US$ 0,001 cada; gás pago à parte | [CDP: redes e preços](https://docs.cdp.coinbase.com/x402/network-support) · [Facilitador](https://docs.cdp.coinbase.com/x402/seller/facilitator) |
| Gás on-chain por liquidação | US$ 0,0001 | **Hipótese conservadora** (transferência USDC na Base L2). Ver [taxas da Base](https://docs.base.org/specifications/transactions/network-fees) |
| Lambda | US$ 0,20/milhão de requisições; US$ 0,0000166667/GB-s; 512 MB, 300 ms, 2 invocações por venda (402 + paga) | [Lambda pricing](https://aws.amazon.com/lambda/pricing/). A página não mostra a taxa ARM; usamos a de x86 (mais cara, conservadora) |
| API Gateway HTTP | US$ 1,00/milhão (até 300 milhões) | [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/) |
| Dados das transportadoras | US$ 20/mês + US$ 0,002 por consulta | **Hipótese** (licença de dados) |
| Logs | US$ 0,50/mês | **Hipótese** |
| Inferência (buyer) | **19.786 tokens de entrada e 839 de saída por tarefa** (5 chamadas ao modelo) | **Medido** na tarefa "Compra útil" (painel: linha "Modelo") |
| Preço Claude Haiku 4.5 | US$ 1,10/M entrada, US$ 5,50/M saída (perfil `us.`) | Fonte secundária ([getmaxim.ai](https://www.getmaxim.ai/bifrost/llm-cost-calculator/provider/bedrock/model/us.anthropic.claude-haiku-4-5-20251001-v1-0)); preço de tabela US$ 1,00 / 5,00. Conferir em [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) |
| KMS (custódia) | US$ 1/chave/mês; US$ 0,15 por 10 mil assinaturas; 2 assinaturas por tarefa | [KMS pricing](https://aws.amazon.com/kms/pricing/): taxa do exemplo "ECC 256"; o free tier não cobre chaves assimétricas |

## Seller (US$/mês)

| Volume | Receita | Liquidação (CDP + gás) | AWS | Dados | Custo total | **Resultado** | **Preço de equilíbrio/consulta** |
|---|---|---|---|---|---|---|---|
| 1.000 | 30,00 | 0,10 | 0,51 | 22,00 | 22,61 | **+7,39** | **0,0226** |
| 20.000 | 600,00 | 21,00 | 0,65 | 60,00 | 81,65 | **+518,35** | **0,0041** |

## Buyer (US$/mês)

Uma tarefa = uma compra deste endpoint (0,03) + uma de pontualidade (0,02), como no cenário "Compra útil".

| Tarefas | Consultas | Inferência | Custódia KMS | Total | **Custo por tarefa** |
|---|---|---|---|---|---|
| 1.000 | 50,00 | 26,38 | 1,03 | 77,41 | **0,0774** |
| 20.000 | 1.000,00 | 527,58 | 1,60 | 1.529,18 | **0,0765** |

Inferência medida: **US$ 0,0264 por tarefa** (Compra útil). Uma tarefa que não compra nada (Prazo folgado: 3 chamadas, 9.830 + 673 tokens) custa **US$ 0,0145** só de inferência.

## Leitura

- **Seller:** o custo fixo de dados domina em volume baixo. O preço de equilíbrio cai de 0,0226 para 0,0041 USDC por consulta. A AWS custa menos de US$ 1/mês nos dois volumes. A tarifa CDP só aparece acima de 1.000 liquidações.
- **Buyer:** a inferência custa **cerca de metade do valor pago pelos dados** (0,026 contra 0,05 por tarefa). Cada rodada com as ferramentas reenvia o histórico ao modelo, por isso o uso real foi 3,3× a estimativa inicial (6.000 tokens). Reduzir chamadas ao modelo, ou usar o modo regras quando o pedido já vem estruturado, é a principal alavanca de custo.
- **Vale a pena?** No KPI (20 envios simulados), o agente reduziu o frete em **R$ 11,02 por envio**. O custo de uma tarefa completa é de **~US$ 0,08**, menos de R$ 0,50 para qualquer câmbio abaixo de R$ 6/US$.
- **Conferência** com o exemplo do enunciado (0,01 USDC, US$ 5 fixos, US$ 0,002 variável): −4,20 em 100 vendas e +66,00 em 10.000. O script reproduz os dois valores.
