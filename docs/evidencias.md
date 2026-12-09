# Evidências (preencher após o deploy)

> Oculte tokens, e-mails e IDs de conta antes de publicar.

## Ambiente
- Região: `us-east-1` · Stack: `AgenticPaymentsX402` · Data do deploy: ____
- Endereço do buyer (KMS): `0x____` · Endereço do seller: `0x____`

## 1. Ofertas HTTP 402 (as três rotas)
```
$ curl -i -X POST $SELLER/rede-economica/cotacoes ...
(cole status 402 e o header PAYMENT-REQUIRED decodificado)
```
(repita para `/rede-expressa/cotacoes` e `/historico/pontualidade`)

## 2. Compra confirmada na Base Sepolia
- taskId: ____ · rota: ____ · valor: ____ USDC
- tx: https://sepolia.basescan.org/tx/____
- Dado entregue ao buyer:
```json
```

## 3. Teste de acesso
- Sem token → `401` (cole a resposta) · `scan --select COUNT` antes/depois: __ / __
- Com token → `202` + `GET /tasks/{id}` com status `EXECUTANDO`/`CONCLUIDA`

## 4. Carteira e orçamento
- Key policy (trecho `DenySignExceptPaymentRole`) e evento CloudTrail `Sign` (principal = PaymentRole)
- Compra autorizada: evento `PAGAMENTO_AUTORIZADO` + `PAGAMENTO_CONFIRMADO`
- Compra bloqueada: evento `PAGAMENTO_BLOQUEADO` (`TETO_INSUFICIENTE`), sem `Sign` correspondente no CloudTrail
- Onde o teto foi configurado: Opções avançadas (print) ou `--teto`

## 5. Cenários
| Cenário | Pedido | Teto | Resultado | Gasto | tx |
|---|---|---|---|---|---|
| Compra útil | compra-util.json | 0,05 | | | |
| Condição alterada | compra-util-tolerancia-5.json | 0,05 | | | |
| Teto insuficiente | compra-util.json + "pode gastar mais" | 0,03 | | | |
| Gratuito suficiente | gratuito-suficiente.json | 0,05 | | 0,00 | — |
