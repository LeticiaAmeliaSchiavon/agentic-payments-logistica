# Viabilidade econômica · `POST /rede-expressa/cotacoes` na Base Mainnet

Simulação de **um endpoint** a **0,03 USDC** por consulta, região **us-east-1**, com 1 USDC = US$ 1, facilitador CDP e dois volumes mensais: **1.000** e **20.000** vendas. As compras da demo acontecem na Base Sepolia. Esta é só a projeção para mainnet.

Recalcule com `npx tsx scripts/viabilidade.ts` depois de atualizar as hipóteses.

## Hipóteses e fontes

> ⚠️ Confira cada tarifa na data da entrega e anote a data ao lado. Os valores marcados como *hipótese* são estimativas próprias.

| Item | Valor usado | Fonte |
|---|---|---|
| Facilitador CDP | 1.000 liquidações/mês grátis, US$ 0,001 por excedente | Enunciado (ref. 04/12/2026) · [Tarifas CDP](https://docs.cdp.coinbase.com/x402/seller/facilitator) |
| Gás de liquidação | Pago pelo facilitador (incluído na tarifa CDP) | Com liquidação própria, estime gás L2 + publicação na L1: [Taxas da Base](https://docs.base.org/specifications/transactions/network-fees) |
| Lambda | US$ 0,20/milhão de req. + US$ 0,0000133334/GB‑s (ARM), 512 MB, 300 ms, 2 invocações por venda (402 + paga) | [Lambda pricing](https://aws.amazon.com/lambda/pricing/) |
| API Gateway HTTP | US$ 1,00/milhão de req. | [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/) |
| Logs | US$ 0,50/mês | *hipótese* |
| Dados | US$ 20/mês fixos + US$ 0,002 por consulta | *hipótese* (licença de dados das transportadoras) |
| Inferência (buyer) | 6.000 tokens de entrada e 600 de saída por tarefa, US$ 1 e US$ 5 por milhão | [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) (modelo pequeno) |
| Custódia (buyer) | KMS US$ 1/chave/mês + US$ 0,15 por 10 mil assinaturas assimétricas | [KMS pricing](https://aws.amazon.com/kms/pricing/) |

## Seller (US$/mês)

| Volume | Receita | Liquidação CDP | AWS | Dados | Custo total | Resultado | Preço de equilíbrio/consulta |
|---|---|---|---|---|---|---|---|
| 1.000 | 30,00 | 0,00 | 0,51 | 22,00 | 22,51 | **+7,49** | 0,0225 |
| 20.000 | 600,00 | 19,00 | 0,63 | 60,00 | 79,63 | **+520,37** | 0,0040 |

## Buyer (US$/mês, comprando o mesmo volume)

| Volume | Consultas | Inferência | Custódia KMS | Total | Custo por consulta |
|---|---|---|---|---|---|
| 1.000 | 30,00 | 9,00 | 1,01 | 40,02 | 0,0400 |
| 20.000 | 600,00 | 180,00 | 1,30 | 781,30 | 0,0391 |

## Leitura

- **Seller:** o custo fixo de dados domina em volume baixo. O preço de equilíbrio cai de 0,0225 para 0,004 USDC por consulta. A AWS é irrelevante (menos de US$ 1) e a tarifa CDP só aparece acima de 1.000 vendas.
- **Buyer:** cada consulta custa cerca de US$ 0,04 com inferência. Ela vale a pena quando muda uma decisão de frete. No KPI, o agente economizou R$ 11 por envio gastando em média 0,02 USDC em consultas.
- **Conferência** com o exemplo do enunciado (0,01 USDC, US$ 5 fixos, US$ 0,002 variável): −4,20 em 100 vendas e +66,00 em 10.000. O script reproduz os dois valores.
