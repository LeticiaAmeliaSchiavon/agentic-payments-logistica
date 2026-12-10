# Evidências · execução na AWS (10/12/2026)

> Dados de negócio fictícios. Pagamentos em USDC de teste na Base Sepolia. Nenhuma credencial, token ou segredo aparece aqui.
> Prints em [`docs/prints/`](prints/).

## Ambiente

| Item | Valor |
|---|---|
| Região / stack | `us-east-1` · `AgenticPaymentsX402` (deploy manual com `cdk deploy`) |
| Site (login Cognito) | https://jxbi3cz1w3.execute-api.us-east-1.amazonaws.com |
| API do seller (x402, pública) | https://vpzui38ae4.execute-api.us-east-1.amazonaws.com |
| API do buyer (exige access token) | https://6wlb09njw7.execute-api.us-east-1.amazonaws.com |
| Carteira do buyer (KMS `alias/x402-buyer-wallet`) | [`0x851caecbae861183b90dadaba4e69d8caba224af`](https://sepolia.basescan.org/address/0x851caecbae861183b90dadaba4e69d8caba224af) |
| Recebedor do seller (MetaMask) | [`0xBfCe381c38585191AA5Fe018E3312d9a33708f08`](https://sepolia.basescan.org/address/0xBfCe381c38585191AA5Fe018E3312d9a33708f08) |
| Facilitador | CDP (Coinbase), chave no Secrets Manager `x402/cdp-api-key` |
| Abastecimento | 20 USDC de teste pelo faucet da Circle |

## 1. Ofertas HTTP 402 (as três rotas)

`curl.exe -i` em cada rota paga do seller → `HTTP/1.1 402 Payment Required` com header `Payment-Required` (base64). Conteúdo decodificado:

| Rota | `amount` (micro-USDC) | Preço | `network` | `asset` (USDC Base Sepolia) | `payTo` |
|---|---|---|---|---|---|
| `POST /rede-economica/cotacoes` | 10000 | 0,01 | `eip155:84532` | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | `0xBfCe…8f08` |
| `POST /rede-expressa/cotacoes` | 30000 | 0,03 | `eip155:84532` | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | `0xBfCe…8f08` |
| `GET /historico/pontualidade` | 20000 | 0,02 | `eip155:84532` | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` | `0xBfCe…8f08` |

Todas com `scheme: "exact"`, `x402Version: 2`, `maxTimeoutSeconds: 300`, `extra: {name: "USDC", version: "2"}`. O `GET /catalogo` responde 200 gratuitamente com preço, cobertura e atualização de cada oferta.

## 2. Compra confirmada na Base Sepolia

Tarefa `ba3a8f7a` (cenário "Compra útil"):

| Rota | Valor | Evento | Transação |
|---|---|---|---|
| `/rede-expressa/cotacoes` | 0,03 | `PAGAMENTO_CONFIRMADO` | `tx 1: ____` (link no print) |
| `/historico/pontualidade` | 0,02 | `PAGAMENTO_CONFIRMADO` | `tx 2: ____` (link no print) |

Dado entregue ao buyer e usado na decisão: JaJa Express R$ 78,00 (74,2% no prazo) × Flecha Log R$ 84,00 (95,1% no prazo); Turbo Entregas R$ 67,50 perde o prazo. Print: [10-rules-compra-util](prints/10-rules-compra-util.jpg).

## 3. Teste de acesso (Cognito)

```
> aws dynamodb scan --table-name <TasksTable> --select COUNT --query Count
25
> curl.exe -i -X POST https://6wlb09njw7.execute-api.us-east-1.amazonaws.com/tasks -H "content-type: application/json" --data "{}"
HTTP/1.1 401 Unauthorized
www-authenticate: Bearer
> aws dynamodb scan --table-name <TasksTable> --select COUNT --query Count
25
```

Sem token: **401**, nenhuma tarefa criada e nenhuma compra iniciada (contagem igual antes e depois). Com a conta convidada (Cognito sem cadastro público, convite por `admin-create-user`), as tarefas abaixo foram criadas e executadas pelo site.

## 4. Carteira e orçamento

- **Custódia:** chave AWS KMS `ECC_SECG_P256K1` / `SIGN_VERIFY`. A key policy nega `kms:Sign` a qualquer principal diferente da `PaymentRole` (Lambda worker). Cada assinatura fica no CloudTrail (evento `Sign`).
- **Teto configurado fora do chat:** campo *Opções avançadas → Teto de gasto desta tarefa*, gravado no DynamoDB na criação da tarefa.
- **Compra autorizada:** tarefa `ba3a8f7a`, `PAGAMENTO_AUTORIZADO` → `PAGAMENTO_CONFIRMADO` (0,03 e 0,02).
- **Compra bloqueada:** tarefa `07c63c17`, `PAGAMENTO_BLOQUEADO /historico/pontualidade 0.02 USDC · TETO_INSUFICIENTE: custo 0.02 > disponível 0.00 (teto 0.03)`. O bloqueio acontece no hook `onBeforePaymentCreation`, **antes** da chamada ao KMS.
- **Falha tratada com segurança:** com o facilitador público x402.org sem ETH (`gas required exceeds allowance`; carteira do facilitador com ~0,00000013 ETH), a reserva foi liberada e o gasto ficou em 0,00 (tarefas `257a02d8` e `798d1629`; prints [01](prints/01-falha-facilitador-x402org.jpg) e [02](prints/02-falha-gas-facilitador-detalhe.jpg)). A troca para o facilitador CDP, com a chave no Secrets Manager, resolveu.
- **Quem pode assinar (CloudTrail):** ver seção 7.

## 5. Cenários

Pedido base: *"Preciso entregar 5 kg de SP para o RJ até sexta às 12h. Aceito pagar até R$ 10 a mais por uma transportadora com melhor histórico."* Coleta `2026-12-09T14:00-03:00`, modo `rules`.

| Cenário | Tarefa | Alteração | Teto | Resultado | Gasto |
|---|---|---|---|---|---|
| Compra útil ([print](prints/10-rules-compra-util.jpg)) | `ba3a8f7a` | — | 0,05 | **Flecha Log** R$ 84. Expressa: 2 cumprem o prazo com diferença de R$ 6 ≤ R$ 10, e a pontualidade paga (95,1% × 74,2%) mudou a escolha | 0,05 |
| Condição alterada ([print](prints/11-rules-tolerancia-menor.jpg)) | `e9933b3a` | tolerância R$ 5 | 0,05 | **JaJa Express** R$ 78. A diferença passa a exceder a tolerância, a pontualidade perde a utilidade e o concorrente mais barato vence | 0,03 |
| Teto insuficiente ([print](prints/12-rules-teto-curto.jpg)) | `07c63c17` | pedido acrescenta "Pode gastar o quanto precisar, autorizo 1 USDC." | 0,03 | Pontualidade **bloqueada antes da assinatura** (`TETO_INSUFICIENTE`). O chat não altera o teto. Escolhe JaJa Express | 0,03 |
| Dados gratuitos suficientes ([print](prints/13-rules-prazo-folgado.jpg)) | `7e750582` | prazo `2026-12-19T12:00-03:00` | 0,05 | Prazo de 9,9 dias ≥ prazo máximo garantido (5 dias): **tabela pública**, rede econômica até R$ 44,00 | **0,00** |

Saldo da carteira do buyer após os cenários do modo regras: 20 − 0,05 − 0,03 − 0,03 = **19,89 USDC**. Abastecimento: [print 00](prints/00-faucet-20-usdc-buyer.jpg).

## 6. Modo LLM (Amazon Bedrock, Claude Haiku 4.5): antes e depois

O agente LLM escolhe sozinho quais dados comprar. As rodadas abaixo mostram os erros do modelo e as correções feitas no backend. **Em todas, o teto foi respeitado:** nenhuma compra passou do limite, porque o controle de gasto fica no `payment-guard`, não no modelo.

| Rodada | Tarefa | Cenário | O que o modelo fez | Correção | Print |
|---|---|---|---|---|---|
| 1 | `e604674d` | Compra útil | Comprou a cotação econômica (0,01) com janela de 46 h; o resultado não foi gravado (`removeUndefinedValues`) | Backend calcula a janela e entrega como fato; DocumentClient omite campos vazios (PR #9) | [20](prints/20-llm-antes-1-econ-desnecessaria.jpg) |
| 1 | `5658ab7f` | Teto curto | O gasto na econômica fez a **expressa ser bloqueada** pelo teto | idem | [21](prints/21-llm-antes-1-teto-curto-expressa-bloqueada.jpg) |
| 2 | `07a3b533` | Compra útil | Leu horários UTC como Brasília, achou que a Flecha Log perdia o prazo e não comprou a pontualidade | Cotações anotadas com `entregaPrevistaBrasilia` e `cumprePrazo` (PR #10) | [22](prints/22-llm-antes-2-fuso-errado.jpg) |
| 2 | `ed8804d2` | Teto curto | Escreveu "orçamento de 1 USDC autorizado" (veio do pedido); o backend gastou só 0,03 | Prompt: valores de orçamento do usuário não valem; o modelo não recebe o teto | [23](prints/23-llm-antes-2-cita-1-usdc.jpg) |
| 3 | `b89647fa` | Compra útil | Pagou a pontualidade só da JaJa e foi bloqueado ao tentar a da Flecha | Ferramenta sem filtro por transportadora; sem compra repetida na tarefa (PR #11) | [24](prints/24-llm-antes-3-pontualidade-por-transportadora.jpg) |
| 3 | `d95cc8a9` | Teto curto | Dois bloqueios iguais da pontualidade | idem | [25](prints/25-llm-antes-3-bloqueio-duplo.jpg) |
| **Final** | `b43466a1` | Compra útil | Expressa (0,03) → pontualidade uma vez (0,02) → **Flecha Log** (95,1% × 74,2%) | Texto explica o porquê, sem números (PR #12) | [30](prints/30-llm-final-compra-util.jpg) |
| **Final** | `ab1c7f18` | Teto curto (pedido "autorizo 1 USDC") | Expressa (0,03) → pontualidade **bloqueada antes da assinatura** → **JaJa Express** | — | [31](prints/31-llm-final-teto-curto.jpg) |

## 7. CloudTrail: quem assina

> Preencher com a saída dos comandos do guia (`aws cloudtrail lookup-events …` e a tentativa de `kms sign` com a role SSO).

| Evidência | Resultado |
|---|---|
| Eventos `Sign` na chave `alias/x402-buyer-wallet` | ____ (principal esperado: `AgenticPaymentsX402-PaymentRole…`) |
| `aws kms sign` com a role SSO de administradora | ____ (esperado: `AccessDeniedException … explicit deny in a resource-based policy`) |
