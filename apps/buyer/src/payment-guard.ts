import { x402Client } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import type { BuyerConfig } from "./config.js";
import type { Ledger } from "./ledger.js";
import type { KmsSigner } from "./kms-signer.js";
import { formatUsdc } from "./money.js";

export class PagamentoBloqueado extends Error {
  constructor(public readonly motivo: string) {
    super(motivo);
  }
}

/**
 * Cria um fetch pagante amarrado a UMA tarefa.
 *
 * O taskId e o teto vêm do backend (fechamento desta função). O modelo de linguagem
 * só escolhe qual endpoint chamar: nenhum argumento dele chega aqui como valor,
 * teto, rede, ativo ou destinatário.
 *
 * Ordem das verificações ANTES de qualquer chamada ao KMS:
 *   rede -> esquema -> ativo -> destinatário -> preço esperado -> reserva atômica no ledger
 */
export function criarFetchPagante(opts: {
  config: BuyerConfig;
  ledger: Ledger;
  taskId: string;
  signer: KmsSigner;
  fetchImpl?: typeof fetch;
}) {
  const { config, ledger, taskId, signer } = opts;
  let pendente: { valor: number; rota: string } | null = null;

  const client = new x402Client();
  client.register(config.network as `${string}:${string}`, new ExactEvmScheme(signer));

  client.onBeforePaymentCreation(async ({ paymentRequired, selectedRequirements: req }) => {
    const rota = new URL(paymentRequired.resource.url).pathname;
    const valor = Number(req.amount);
    const bloquear = async (motivo: string) => {
      await ledger.registrar(taskId, { tipo: "PAGAMENTO_BLOQUEADO", rota, valorUSDC: formatUsdc(valor || 0), motivo });
      return { abort: true as const, reason: motivo };
    };

    if (req.network !== config.network) return bloquear(`rede não permitida: ${req.network}`);
    if (req.scheme !== "exact") return bloquear(`esquema não permitido: ${req.scheme}`);
    if (req.asset.toLowerCase() !== config.usdcAsset) return bloquear(`ativo não permitido: ${req.asset}`);
    if (req.payTo.toLowerCase() !== config.sellerPayTo) return bloquear(`destinatário não permitido: ${req.payTo}`);
    const esperado = config.precosEsperados[rota];
    if (esperado === undefined) return bloquear(`rota sem preço cadastrado: ${rota}`);
    if (!Number.isSafeInteger(valor) || valor !== esperado)
      return bloquear(`preço divergente: ${req.amount} (esperado ${esperado})`);

    const reserva = await ledger.reservar(taskId, valor);
    if (!reserva) {
      const t = await ledger.obter(taskId);
      return bloquear(
        `TETO_INSUFICIENTE: custo ${formatUsdc(valor)} > disponível ${formatUsdc(t?.disponivel ?? 0)} (teto ${formatUsdc(t?.teto ?? 0)})`,
      );
    }
    pendente = { valor, rota };
    await ledger.registrar(taskId, { tipo: "PAGAMENTO_AUTORIZADO", rota, valorUSDC: formatUsdc(valor) });
  });

  const liberar = async (motivo: string) => {
    if (!pendente) return;
    const p = pendente;
    pendente = null;
    await ledger.liberar(taskId, p.valor);
    await ledger.registrar(taskId, { tipo: "PAGAMENTO_LIBERADO", rota: p.rota, valorUSDC: formatUsdc(p.valor), motivo });
  };

  client.onPaymentCreationFailure(async ({ error }) => {
    await liberar(`falha ao criar pagamento: ${error.message}`);
  });

  client.onPaymentResponse(async (ctx) => {
    if (!pendente) return;
    if (ctx.settleResponse?.success) {
      const p = pendente;
      pendente = null;
      await ledger.confirmar(taskId, p.valor);
      await ledger.registrar(taskId, {
        tipo: "PAGAMENTO_CONFIRMADO",
        rota: p.rota,
        valorUSDC: formatUsdc(p.valor),
        tx: ctx.settleResponse.transaction,
        rede: ctx.settleResponse.network,
      });
    } else if (ctx.settleResponse?.transaction) {
      // Falha COM hash de transação: o dinheiro pode ter saído. Mantemos a reserva
      // (continua contando contra o teto) e registramos para conciliação manual.
      const p = pendente;
      pendente = null;
      await ledger.registrar(taskId, {
        tipo: "PAGAMENTO_INCERTO",
        rota: p.rota,
        valorUSDC: formatUsdc(p.valor),
        motivo: ctx.settleResponse.errorReason,
        detalhe: ctx.settleResponse.errorMessage,
        tx: ctx.settleResponse.transaction,
      });
    } else {
      const sr = ctx.settleResponse;
      await liberar([sr?.errorReason, sr?.errorMessage].filter(Boolean).join(": ") || ctx.error?.message || "pagamento não liquidado");
    }
  });

  const payingFetch = wrapFetchWithPayment(opts.fetchImpl ?? fetch, client);

  return async function fetchPagante(input: string, init?: RequestInit): Promise<Response> {
    try {
      return await payingFetch(input, init);
    } catch (e) {
      await liberar(`erro de transporte: ${(e as Error).message}`);
      const msg = (e as Error).message ?? String(e);
      if (/TETO_INSUFICIENTE|não permitid|divergente|sem preço/.test(msg)) throw new PagamentoBloqueado(msg);
      throw e;
    } finally {
      // Segurança: se nenhuma resposta de liquidação chegou, não deixa reserva presa.
      await liberar("sem confirmação de liquidação");
    }
  };
}
