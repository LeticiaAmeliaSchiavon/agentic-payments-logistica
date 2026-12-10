# Instruções para agentes de código

Projeto: desafio "Agentic Payments com x402", trilha **Logística**. Monorepo npm workspaces.

## Mapa
- `apps/seller` — API Express com 3 rotas pagas (x402 v2, Base Sepolia) + `/catalogo` gratuito.
- `apps/buyer` — agente (regras ou Bedrock), signer KMS, ledger de orçamento, Lambdas e CLI.
- `apps/web` — página única (login Cognito, Opções avançadas com o teto), servida pela Lambda `web-lambda.ts`.
- `infra` — CDK (KMS, DynamoDB, Cognito, API Gateway, Lambda). Sem CloudFront: a conta do curso o bloqueia por SCP.
- `test-utils` — facilitador e KMS **falsos**, só para testes.

## Comandos
```bash
npm ci
npm run lint && npm run typecheck && npm test   # rode antes de abrir PR
npm run kpi -w apps/buyer                        # KPI dos 20 envios simulados
npm run synth -w infra                           # synth sem deploy
```

## Regras que não podem ser quebradas
1. **Nunca** leia, gere ou grave chave privada em env, arquivo, Git, prompt ou log. A carteira é KMS (`kms-signer.ts`).
2. O **teto** só nasce em `resolverTeto` (requisição autenticada ou `--teto` da CLI) e é imutável no ledger. Não crie ferramenta, parâmetro de tool ou rota que altere teto, valor, rede, ativo ou destinatário.
3. Toda compra passa por `payment-guard.ts`: rede → esquema → ativo → destinatário → preço esperado → reserva atômica, **antes** do KMS. Novos endpoints pagos exigem entrada em `PRECOS_PADRAO`.
4. Rotas do buyer exigem access token Cognito (autorizador JWT + checagem no handler). Rotas do seller ficam sem Cognito.
5. **Deploy é manual** (`cdk deploy` no terminal). Não adicione deploy ao GitHub Actions, nem com aprovação.
6. Dados de negócio são fictícios e determinísticos (`apps/seller/src/data.ts`); se mudar, atualize os testes de cenário e o README.

## Estilo
TypeScript estrito, ESM, valores monetários de cripto em inteiros (micro-USDC, `money.ts`), nada de float para dinheiro on-chain. Mensagens e docs em português.
