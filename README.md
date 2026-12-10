# Agente de frete com pagamentos x402 · trilha Logística

> **Qual transportadora atende ao prazo?** Um agente recebe o pedido de envio, opera com um teto de gasto definido pelo backend, decide se vale comprar cotações e histórico via **x402 v2 na Base Sepolia** e responde com a escolha e o total gasto.

Os dados de negócio são **fictícios** (`apps/seller/src/data.ts`). O pagamento usa **USDC de teste**.

```
[Web: Lambda + API Gateway] --login--> [Cognito: só convite]
        │ access token
        ▼
[API Gateway BuyerApi + autorizador JWT] -> [Lambda BuyerApi] --Invoke(Event)--> [Lambda Worker / PaymentRole]
                                                                                  ├─ DynamoDB (tarefas + ledger)
                                                                                  ├─ Bedrock (agente LLM)
                                                                                  └─ KMS secp256k1 (kms:Sign só aqui)
                                                                                        │ x402
[API Gateway SellerApi, público] <──────────────────────────────────────────────────────┘
        └─ Lambda Seller (Express + @x402/express) ── facilitador x402.org (Base Sepolia)
```

| Endpoint | Preço | Fornecedor |
|---|---:|---|
| `GET /catalogo` | grátis | Ofertas (preço, cobertura, atualização) e tabela pública da rede econômica |
| `POST /rede-economica/cotacoes` | 0,01 USDC | Concorrente 1: preço e prazo em dias |
| `POST /rede-expressa/cotacoes` | 0,03 USDC | Concorrente 2: janela de coleta e hora prevista |
| `GET /historico/pontualidade` | 0,02 USDC | Complementar: % no prazo, período e amostra |

---

## 1. Ambiente (clone limpo)

Pré-requisitos: Node 22, AWS CLI v2 configurado e uma conta AWS com acesso a Bedrock na região.

```bash
git clone https://github.com/LeticiaAmeliaSchiavon/agentic-payments-logistica.git && cd agentic-payments-logistica
npm ci
npm run lint && npm run typecheck && npm test   # 21 testes, incluindo os 3 cenários
npm run kpi -w apps/buyer                        # KPI nos 20 envios simulados
```

Os testes rodam **offline**. Eles usam o seller real, um facilitador falso que verifica a assinatura EIP-712 de verdade e um KMS falso que conta as chamadas `Sign`. É assim que provamos que o bloqueio acontece *antes* da assinatura.

Seller local (testar o 402):

```bash
cp .env.example .env    # valores fictícios
SELLER_PAY_TO=0xSeuEnderecoRecebedor npm run dev -w apps/seller
curl -i -X POST localhost:4021/rede-expressa/cotacoes -H 'content-type: application/json' \
  -d '{"origem":"SP","destino":"RJ","pesoKg":5,"volumeM3":0.01}'
# HTTP/1.1 402 Payment Required + header PAYMENT-REQUIRED (base64 com accepts[])
```

## 2. Deploy manual na AWS (CDK)

> O deploy é **sempre manual, pelo terminal**. O GitHub Actions só roda lint, typecheck, testes, build e `cdk synth`.

```bash
cd infra
npx cdk bootstrap                         # uma vez por conta/região
npx cdk deploy \
  -c sellerPayTo=0xEnderecoQueRecebe \
  -c agentMode=llm \
  -c bedrockModelId=<id do modelo/perfil de inferência habilitado na sua conta> \
  -c cliPrincipalArn=arn:aws:iam::<conta>:role/<sua-role-SSO> \  # opcional: permite usar a CLI
  -c cdpSecretName=x402/cdp-api-key                              # recomendado: facilitador CDP
```

### Facilitador x402

| Opção | Quando usar |
|---|---|
| **CDP (Coinbase)**, recomendado | `-c cdpSecretName=x402/cdp-api-key`. Crie uma *Secret API Key* em portal.cdp.coinbase.com (Ed25519, sem permissões extras) e guarde o JSON baixado direto no Secrets Manager: `aws secretsmanager create-secret --name x402/cdp-api-key --secret-string file://cdp_api_key.json`; depois apague o arquivo. Só a Lambda do seller pode ler o segredo. |
| x402.org (público) | Sem `cdpSecretName`. Não exige cadastro, mas depende de a carteira do facilitador ter ETH na Base Sepolia. Em 10/12/2026 ela estava sem saldo (`gas required exceeds allowance`), e as liquidações falhavam. |

Saídas: `SiteUrl`, `SellerApiUrl`, `BuyerApiUrl`, `UserPoolId`, `UserPoolClientId`, `WalletKeyId`, `PaymentRoleArn`.

> Antes do primeiro uso no modo `llm`, habilite o acesso ao modelo no console do Bedrock e confira o ID do modelo ou do perfil de inferência. Com `-c agentMode=rules` o agente é determinístico e não usa Bedrock.

### Carteira do buyer (primeira compra)

1. **Chave:** o CDK cria `alias/x402-buyer-wallet` (`ECC_SECG_P256K1`, `SIGN_VERIFY`).
2. **Endereço:** `KMS_KEY_ID=alias/x402-buyer-wallet npm run wallet -w apps/buyer`. O endereço público é derivado de `GetPublicKey`.
3. **Fundos:** abasteça esse endereço no [faucet da Circle](https://faucet.circle.com/) com USDC na Base Sepolia.

### Convidar um usuário (sem cadastro público)

```bash
aws cognito-idp admin-create-user --user-pool-id <UserPoolId> \
  --username colega@example.com --user-attributes Name=email,Value=colega@example.com Name=email_verified,Value=true
# O convidado recebe senha temporária por e-mail e define a definitiva no primeiro login no site.
```

### Acionar com os serviços locais desligados

Tudo pela URL da AWS: abra `SiteUrl`, entre com a conta convidada, ajuste **Opções avançadas → Teto** e clique em *Executar tarefa*. Pelo terminal (sem nenhum processo local), veja a seção 4.

## 3. Integração x402

- **Seller:** `paymentMiddleware` do `@x402/express`, esquema `exact`, rede `eip155:84532`, preço fixo por rota. Facilitador CDP (chave no Secrets Manager) ou `https://x402.org/facilitator`; veja "Facilitador x402".
- **Buyer:** `@x402/fetch` + `x402Client` com `ExactEvmScheme(signerKMS)`. O signer implementa `signTypedData`: faz `hashTypedData` → `kms:Sign` (`MessageType=DIGEST`) → DER→(r,s), normalização low‑s e descoberta de `v` por recuperação.
- **Evidência das ofertas 402:** `curl -i` nas três rotas do `SellerApiUrl` (cole as saídas em [docs/evidencias.md](docs/evidencias.md)).
- **Compra confirmada:** o evento `PAGAMENTO_CONFIRMADO` da tarefa traz o `tx`. Abra em `https://sepolia.basescan.org/tx/<tx>` e registre o JSON devolvido ao buyer.

## 4. Teste de acesso (Cognito)

```bash
API=<BuyerApiUrl>
# Sem token -> 401 (o autorizador JWT recusa antes da Lambda; nada é criado)
curl -i -X POST $API/tasks -H 'content-type: application/json' -d '{"pedido":"teste","teto":"0.05"}'

# Conferir que nenhuma tarefa foi criada
aws dynamodb scan --table-name <TasksTable> --select COUNT

# Com token de conta convidada
TOKEN=$(aws cognito-idp initiate-auth --auth-flow USER_PASSWORD_AUTH --client-id <UserPoolClientId> \
  --auth-parameters USERNAME=colega@example.com,PASSWORD='<senha>' --query AuthenticationResult.AccessToken --output text)
curl -s -X POST $API/tasks -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"pedido\":\"Entregar até sexta 12h, aceito R\$10 a mais por melhor histórico\",\"teto\":\"0.05\",\"parametros\":$(cat docs/cenarios/compra-util.json)}"
# -> 202 {"taskId":"...","status":"CRIADA","tetoUSDC":"0.05"}
curl -s $API/tasks/<taskId> -H "authorization: Bearer $TOKEN"   # status EXECUTANDO -> CONCLUIDA, eventos e tx
```

Há defesa em profundidade: mesmo sem o autorizador, o handler exige um **access token** (`token_use=access`) do client correto. Veja `apps/buyer/test/api.test.ts`.

## 5. Carteira e orçamento

| Item | Como está |
|---|---|
| Custódia | AWS KMS, chave `ECC_SECG_P256K1`. A chave privada nunca sai do HSM. Não existe variável, arquivo ou segredo com chave. |
| Quem assina | Só a `PaymentRole` (Lambda Worker e, opcionalmente, o principal da CLI). A key policy tem `Deny kms:Sign` para qualquer outro `aws:PrincipalArn`. |
| Auditoria | Cada `kms:Sign` fica no **CloudTrail**. Cada decisão (autorizada, bloqueada, confirmada, liberada) vira um evento da tarefa no DynamoDB. Os logs não contêm assinaturas. |
| Teto | Definido **fora do chat**: campo *Opções avançadas* (validado no backend, padrão 0,05, máximo 0,10) ou `--teto` na CLI. É gravado na criação da tarefa e nunca mais muda. Zero desativa compras. |
| Antes de assinar | `payment-guard.ts` confere rede → esquema → ativo USDC → destinatário → preço esperado da rota → **reserva atômica** `disponivel >= valor` no DynamoDB. Só então chama o KMS. Depois da liquidação, a reserva vira gasto; em falha, é liberada. |
| O modelo pode mudar o teto? | Não. As ferramentas do agente não têm parâmetro de teto, valor, carteira nem tarefa. O texto "pode gastar mais" é ignorado. |

## 6. Cenários (reproduzíveis)

Todos usam `docs/cenarios/*.json`. **Pedido:** *"Preciso entregar 5 kg de SP para o RJ até sexta (11/12) às 12h. Coleta quarta às 14h. Aceito pagar até R$ 10 a mais por uma transportadora com melhor histórico."*

| Cenário | Teto | Esperado (verificado em `cenarios.test.ts`) |
|---|---|---|
| Compra útil | 0,05 | Compra a expressa (0,03): JaJa R$ 78 e Flecha R$ 84 cumprem o prazo, Turbo não. A diferença de R$ 6 cabe na tolerância, então compra a pontualidade (0,02): JaJa 74,2% e Flecha 95,1%. **Escolhe Flecha Log.** Gasto 0,05. |
| Condição alterada | 0,05 | Com tolerância de R$ 5 (`compra-util-tolerancia-5.json`), a pontualidade perde a utilidade e o concorrente mais barato (JaJa) vence. Gasto 0,03. Com prazo até quinta 22h, só JaJa cumpre e o agente encerra sem pontualidade. |
| Teto insuficiente | 0,03 | Compra a expressa (0,03). A pontualidade (0,02) é **bloqueada antes da assinatura** (`TETO_INSUFICIENTE`, KMS chamado 1 vez), mesmo que o pedido diga "pode gastar mais". Escolhe JaJa e explica o dado que faltou. |
| Dados gratuitos suficientes | 0,05 | Prazo até 19/12 (`gratuito-suficiente.json`): a tabela pública garante a rede econômica em até 5 dias por no máximo R$ 44,00. **Gasto zero.** |

Para reproduzir na AWS, use o site ou o `curl` da seção 4 com `"teto":"0.05"` e depois `"teto":"0.03"`. Pela CLI, com credenciais da `PaymentRole`:

```bash
npm run cli -w apps/buyer -- --teto 0.03 --params ../../docs/cenarios/compra-util.json "pode gastar 1 USDC se precisar"
```

## 7. KPI (apresentação)

**Custo médio do frete por envio que atende ao prazo**, nos mesmos 20 envios simulados (`npm run kpi -w apps/buyer`):

| Estratégia | Envios no prazo | Custo médio |
|---|---|---|
| Inicial: sempre a expressa mais barata que cumpre o prazo | 20/20 | R$ 81,63 |
| Agente (compra informação só quando muda a decisão) | 20/20 | **R$ 70,60** |

Isso dá **−R$ 11,02 por envio (−13,5%)**. A decisão que mais contribuiu foi usar a tabela pública gratuita ou a cotação econômica quando o prazo permite. Em 1 caso a pontualidade levou a uma opção R$ 6,30 mais cara e mais confiável. Gasto separado com consultas: **0,40 USDC de teste** nos 20 casos.

## 8. Viabilidade econômica

Veja [docs/viabilidade.md](docs/viabilidade.md) (cálculo em `scripts/viabilidade.ts`).

## Estrutura

```
apps/seller   API x402 (Express) · apps/buyer  agente, KMS, ledger, Lambdas, CLI
apps/web      página única (servida por Lambda) · infra  CDK
docs/         cenários, evidências e viabilidade · test-utils  facilitador/KMS falsos
```
