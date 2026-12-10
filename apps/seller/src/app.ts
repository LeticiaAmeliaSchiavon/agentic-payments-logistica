import express, { type Request, type Response } from "express";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import {
  consultarPontualidade,
  cotarEconomica,
  cotarExpressa,
  tabelaPublicaEconomica,
  type PedidoCotacao,
} from "./data.js";

export const BASE_SEPOLIA = "eip155:84532" as const;

/** Ofertas publicadas gratuitamente: preço, cobertura e atualização. */
export const OFERTAS = [
  {
    rota: "POST /rede-economica/cotacoes",
    precoUSDC: "0.01",
    fornecedor: "Rede Econômica (concorrente 1)",
    informacao: "Cotações por rota, peso e volume, com preço e prazo em dias.",
    cobertura: "SP-RJ, SP-BH, SP-CWB, RJ-BH · até 100 kg taxáveis",
    atualizacao: "Diária (00:00 BRT)",
    prazoTipicoDias: "3 a 5",
  },
  {
    rota: "POST /rede-expressa/cotacoes",
    precoUSDC: "0.03",
    fornecedor: "Rede Expressa (concorrente 2)",
    informacao: "Cotações com janela de coleta e hora prevista de entrega.",
    cobertura: "SP-RJ, SP-BH, SP-CWB, RJ-BH · até 100 kg taxáveis",
    atualizacao: "No momento da consulta",
    prazoTipicoHoras: "26 a 66",
  },
  {
    rota: "GET /historico/pontualidade",
    precoUSDC: "0.02",
    fornecedor: "Histórico de pontualidade (complementar)",
    informacao: "Percentual de entregas no prazo por transportadora e rota, com período e amostra.",
    cobertura: "Todas as transportadoras das duas redes",
    atualizacao: "Mensal",
  },
] as const;

export interface SellerOptions {
  payTo: `0x${string}`;
  network?: typeof BASE_SEPOLIA;
  facilitatorUrl?: string;
  /** Injetável em testes. */
  facilitator?: FacilitatorClient;
  /** Data de referência fixa (testes/cenários). */
  agora?: () => Date;
}

function lerPedido(req: Request): PedidoCotacao | string {
  const b = req.body ?? {};
  const { origem, destino, pesoKg, volumeM3, coleta } = b;
  if (typeof origem !== "string" || typeof destino !== "string") return "origem e destino são obrigatórios";
  if (typeof pesoKg !== "number" || pesoKg <= 0 || pesoKg > 100) return "pesoKg deve estar entre 0 e 100";
  if (typeof volumeM3 !== "number" || volumeM3 < 0) return "volumeM3 inválido";
  if (coleta !== undefined && Number.isNaN(Date.parse(coleta))) return "coleta deve ser ISO 8601";
  return { origem, destino, pesoKg, volumeM3, coleta };
}

export function createSellerApp(opts: SellerOptions) {
  const network = opts.network ?? BASE_SEPOLIA;
  const agora = opts.agora ?? (() => new Date());
  const facilitator =
    opts.facilitator ??
    new HTTPFacilitatorClient({ url: opts.facilitatorUrl ?? "https://x402.org/facilitator", timeoutMs: 10_000 });

  // Sincronização com o facilitador (GET /supported) feita por nós, e não em segundo plano
  // pelo middleware: na Lambda, uma promessa pendente "congela" entre invocações e estoura o
  // timeout na requisição seguinte. Na Lambda, aguardamos `pronto()` durante o INIT.
  const resourceServer = new x402ResourceServer(facilitator).register(network, new ExactEvmScheme());

  // Logs estruturados (CloudWatch) de cada verificação e liquidação. Sem assinaturas nem payloads.
  const log = (o: Record<string, unknown>) => console.log(JSON.stringify(o));
  resourceServer.onAfterVerify(async (c) =>
    log({ evento: "X402_VERIFY", valido: c.result.isValid, motivo: c.result.invalidReason, detalhe: c.result.invalidMessage, pagador: c.result.payer, valor: c.requirements.amount }),
  );
  resourceServer.onVerifyFailure(async (c) => log({ evento: "X402_VERIFY_ERRO", erro: c.error.message, valor: c.requirements.amount }));
  resourceServer.onAfterSettle(async (c) =>
    log({ evento: "X402_SETTLE", sucesso: c.result.success, motivo: c.result.errorReason, detalhe: c.result.errorMessage, tx: c.result.transaction, valor: c.requirements.amount }),
  );
  resourceServer.onSettleFailure(async (c) => log({ evento: "X402_SETTLE_ERRO", erro: c.error.message, valor: c.requirements.amount }));
  let sincronizacao: Promise<void> | null = null;
  const pronto = () => {
    sincronizacao ??= resourceServer.initialize().catch((e) => {
      sincronizacao = null; // permite nova tentativa na próxima requisição
      throw e;
    });
    return sincronizacao;
  };

  const accepts = (price: string) => [{ scheme: "exact", price: `$${price}`, network, payTo: opts.payTo }];

  const app = express();
  app.use(express.json({ limit: "16kb" }));

  // --- Rotas GRATUITAS (sem login, sem pagamento) ---
  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.get("/catalogo", (_req, res) =>
    res.json({
      rede: network,
      ativo: "USDC (teste)",
      recebedor: opts.payTo,
      ofertas: OFERTAS,
      tabelaPublicaEconomica: tabelaPublicaEconomica(),
      observacao: "Dados fictícios para fins didáticos.",
    }),
  );

  // --- Rotas PAGAS (x402 v2) ---
  app.locals.x402Pronto = pronto;
  app.use(async (_req, res, next) => {
    try {
      await pronto();
      next();
    } catch (e) {
      res.status(503).json({ erro: "facilitador x402 indisponível, tente novamente", detalhe: (e as Error).message });
    }
  });
  app.use(
    paymentMiddleware(
      {
        "POST /rede-economica/cotacoes": {
          accepts: accepts("0.01"),
          description: "Cotações da rede econômica (preço e prazo em dias)",
          mimeType: "application/json",
        },
        "POST /rede-expressa/cotacoes": {
          accepts: accepts("0.03"),
          description: "Cotações expressas com janela de coleta e hora prevista",
          mimeType: "application/json",
        },
        "GET /historico/pontualidade": {
          accepts: accepts("0.02"),
          description: "Pontualidade por transportadora e rota",
          mimeType: "application/json",
        },
      },
      resourceServer,
      undefined,
      undefined,
      false, // a sincronização é controlada por `pronto()` acima
    ),
  );

  app.post("/rede-economica/cotacoes", (req: Request, res: Response) => {
    const p = lerPedido(req);
    if (typeof p === "string") return res.status(400).json({ erro: p });
    const r = cotarEconomica(p, agora());
    return r ? res.json(r) : res.status(404).json({ erro: "rota não coberta" });
  });

  app.post("/rede-expressa/cotacoes", (req: Request, res: Response) => {
    const p = lerPedido(req);
    if (typeof p === "string") return res.status(400).json({ erro: p });
    const r = cotarExpressa(p, agora());
    return r ? res.json(r) : res.status(404).json({ erro: "rota não coberta" });
  });

  app.get("/historico/pontualidade", (req: Request, res: Response) => {
    const { transportadora, origem, destino } = req.query as Record<string, string | undefined>;
    if (!origem || !destino) return res.status(400).json({ erro: "origem e destino são obrigatórios" });
    const r = consultarPontualidade(transportadora, origem, destino);
    return r ? res.json(r) : res.status(404).json({ erro: "rota não coberta" });
  });

  return app;
}
