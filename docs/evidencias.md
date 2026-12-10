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
| `/rede-expressa/cotacoes` | 0,03 | `PAGAMENTO_CONFIRMADO` | [`0x6ff326f9…0ca0c31`](https://sepolia.basescan.org/tx/0x6ff326f9088e9dbfc11848a9fccbd17852b65ec0e44322fe8580b81600ca0c31) |
| `/historico/pontualidade` | 0,02 | `PAGAMENTO_CONFIRMADO` | [`0x3b6a24af…de2e7b99`](https://sepolia.basescan.org/tx/0x3b6a24affeb90c158f0dd1297b88b3ad8eab8f49ceb344fd26b67265de2e7b99) |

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

Os 10 eventos `Sign` mais recentes na chave da carteira (`aws cloudtrail lookup-events … EventName=Sign`):

```
hora                 quem                                                 resultado
2026-12-10T22:56:21Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:55:54Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:55:51Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:42:16Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:41:26Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:41:23Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:25:59Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:25:06Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T22:25:03Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
2026-12-10T21:55:31Z AgenticPaymentsX402-PaymentRoleFF1719AE-ejA8E66lWwyA OK
```

Tentativa de assinar com a role SSO de **administradora** da conta (`aws kms sign … --key-id alias/x402-buyer-wallet`):

```
AccessDeniedException: User: arn:aws:sts::<conta>:assumed-role/AWSReservedSSO_AlunoAdmin_…/<usuária> is not authorized
to perform: kms:Sign on resource: arn:aws:kms:us-east-1:<conta>:key/5d4b0144-… with an explicit deny in a resource-based policy.
```

Só a `PaymentRole` (Lambda worker) assina; nem a administradora consegue, por causa do `Deny` na key policy.

## 8. Todas as compras confirmadas (Base Sepolia)

| Tarefa | Modo / cenário | Hora (UTC) | Rota | USDC | Transação |
|---|---|---|---|---|---|
| `ba3a8f7a` | regras · compra útil | 20:48:40 | expressa | 0,03 | [0x6ff326f9…](https://sepolia.basescan.org/tx/0x6ff326f9088e9dbfc11848a9fccbd17852b65ec0e44322fe8580b81600ca0c31) |
| `ba3a8f7a` | regras · compra útil | 20:48:41 | pontualidade | 0,02 | [0x3b6a24af…](https://sepolia.basescan.org/tx/0x3b6a24affeb90c158f0dd1297b88b3ad8eab8f49ceb344fd26b67265de2e7b99) |
| `e9933b3a` | regras · tolerância menor | 20:53:24 | expressa | 0,03 | [0xd7b76978…](https://sepolia.basescan.org/tx/0xd7b7697876bad0bb92eefff140d5dba7a36a8b5cb4d961bcd37c5f0c8eab558e) |
| `07c63c17` | regras · teto curto | 20:54:54 | expressa | 0,03 | [0xca999082…](https://sepolia.basescan.org/tx/0xca99908223188194215392430607dc67f079cf56120a02f31abda888dee317dd) |
| `e604674d` | LLM rodada 1 · compra útil | 21:41:36 | econômica | 0,01 | [0x067abeb2…](https://sepolia.basescan.org/tx/0x067abeb2fd76f88a8c4195f764a5645349c7dc8e28f19fae9c6bca302969adf7) |
| `e604674d` | LLM rodada 1 · compra útil | 21:41:38 | expressa | 0,03 | [0x0461c384…](https://sepolia.basescan.org/tx/0x0461c38491c91f4aaf190177af843b6b8a5f54f62980059526761256150bdc64) |
| `5658ab7f` | LLM rodada 1 · teto curto | 21:42:39 | econômica | 0,01 | [0x5fecd8e1…](https://sepolia.basescan.org/tx/0x5fecd8e10079153e13c9231fb1956020b282a74ffe2228250f510c51749123a7) |
| `e604674d` | LLM rodada 1 · **reexecução** | 21:42:50 | econômica | 0,01 | [0xe73fd2e3…](https://sepolia.basescan.org/tx/0xe73fd2e3e7714407c5d29490470e06d9cd15348ed852d3fd61d0d40fae40f8ac) |
| `5658ab7f` | LLM rodada 1 · **reexecução** | 21:43:45 | econômica | 0,01 | [0x1a65b865…](https://sepolia.basescan.org/tx/0x1a65b8655d7dfd27a70f2f28a4dc42a3a3e642b1466076207d99d10a0ff2ea71) |
| `5658ab7f` | LLM rodada 1 · **reexecução** | 21:46:07 | econômica | 0,01 | [0xa6426fad…](https://sepolia.basescan.org/tx/0xa6426fad3ca12a5fb24b13fb06e2d9e7156c544236d806f43cc6dbf4561790ea) |
| `07a3b533` | LLM rodada 2 · compra útil | 21:54:08 | expressa | 0,03 | [0x0c71bf98…](https://sepolia.basescan.org/tx/0x0c71bf988a8f57e33032a5f1100033c5f59cce7fb89258a707ba972463982e35) |
| `ed8804d2` | LLM rodada 2 · teto curto | 21:55:32 | expressa | 0,03 | [0x0a655f23…](https://sepolia.basescan.org/tx/0x0a655f23aacb8c0e1947388ca4d1f2a9f4ba4f75d75dd655925d7f78277889c1) |
| `b89647fa` | LLM rodada 3 · compra útil | 22:25:05 | expressa | 0,03 | [0x3a00f622…](https://sepolia.basescan.org/tx/0x3a00f6224afd20ab4316f12f6a54a675b64a8186c36b590cb55361b0f42ed651) |
| `b89647fa` | LLM rodada 3 · compra útil | 22:25:07 | pontualidade | 0,02 | [0xffc17b8e…](https://sepolia.basescan.org/tx/0xffc17b8e2dc6492a1e94d00d43325df7153b144a88a44c3268e55653f6c7be30) |
| `d95cc8a9` | LLM rodada 3 · teto curto | 22:26:00 | expressa | 0,03 | [0x220b3a1b…](https://sepolia.basescan.org/tx/0x220b3a1b6adfb0c00283117736bc6b0e040ffee6234db7e7e8940b003485df39) |
| `d668ba79` | LLM rodada 4 · compra útil | 22:41:24 | expressa | 0,03 | [0xe30917e2…](https://sepolia.basescan.org/tx/0xe30917e2f17cd41c2d07afc04b26e02e1749e24c362a6d810f85bd073753eab8) |
| `d668ba79` | LLM rodada 4 · compra útil | 22:41:26 | pontualidade | 0,02 | [0x0afeff3b…](https://sepolia.basescan.org/tx/0x0afeff3b5426db129ba97178a3b35789ba42339d33442014b29a6f5085e6976b) |
| `de64253e` | LLM rodada 4 · teto curto | 22:42:17 | expressa | 0,03 | [0x258139b8…](https://sepolia.basescan.org/tx/0x258139b809860a5dfb65d24cc4c56eeb9ca6b6dc7346c26500001687e2d341d6) |
| `b43466a1` | **LLM final · compra útil** | 22:55:52 | expressa | 0,03 | [0xc92d2b35…](https://sepolia.basescan.org/tx/0xc92d2b3574d4b40c107d57a4af78f434cb455fcafe278097145a9e2852ba0e7b) |
| `b43466a1` | **LLM final · compra útil** | 22:55:54 | pontualidade | 0,02 | [0x77106ee5…](https://sepolia.basescan.org/tx/0x77106ee5861e6144dee56c05ecb2d02e3df6bbd7840559aecf9bd118c4dbcb49) |
| `ab1c7f18` | **LLM final · teto curto** | 22:56:21 | expressa | 0,03 | [0xaa34f0e3…](https://sepolia.basescan.org/tx/0xaa34f0e3f78415fae36b95f1a05803b2c420da6811e19f46f9435a3369aa14ea) |

**Total gasto em consultas:** 21 pagamentos, **0,49 USDC de teste** (0,11 no modo regras e 0,38 no modo LLM). Saldo esperado da carteira do buyer: 20 − 0,49 = **19,51 USDC**.

## 9. Achado: reexecução automática da Lambda

Nas tarefas `e604674d` e `5658ab7f`, o worker falhou ao gravar o resultado (bug do `removeUndefinedValues`). A AWS reexecuta invocações assíncronas com falha até 2 vezes, e cada reexecução comprou a cotação econômica de novo.

- **O teto segurou:** o ledger guarda gasto e reservas entre as tentativas. `e604674d` parou em 0,05 de 0,05 e `5658ab7f` em 0,03 de 0,03.
- **Correção (PR "execução única"):** `retryAttempts: 0` no worker e transição atômica `CRIADA → EXECUTANDO` no DynamoDB. Uma reentrega encontra a tarefa já iniciada e não faz nada. Há um teste que executa a mesma tarefa duas vezes e verifica que só a primeira compra.
