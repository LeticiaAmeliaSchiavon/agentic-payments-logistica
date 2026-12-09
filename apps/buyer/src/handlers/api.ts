import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from "aws-lambda";
import type { BuyerConfig } from "../config.js";
import type { Ledger } from "../ledger.js";
import { ErroValidacao, resolverTeto, validarParametros } from "../tasks.js";
import { formatUsdc } from "../money.js";

type Evento = APIGatewayProxyEventV2WithJWTAuthorizer;

const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * API do buyer (atrás do autorizador JWT do Cognito no API Gateway).
 * Defesa em profundidade: mesmo que a rota seja publicada sem autorizador por engano,
 * o handler recusa (401) qualquer requisição sem claims de um access token válido,
 * ANTES de criar tarefa ou acionar o buyer.
 */
export function createApiHandler(deps: {
  config: BuyerConfig;
  ledger: Ledger;
  dispararWorker: (taskId: string) => Promise<void>;
  userPoolClientId?: string;
}) {
  return async (event: Evento): Promise<APIGatewayProxyResultV2> => {
    const claims = event.requestContext?.authorizer?.jwt?.claims;
    const sub = claims?.sub as string | undefined;
    const tokenUse = claims?.token_use;
    const clientOk = !deps.userPoolClientId || claims?.client_id === deps.userPoolClientId;
    if (!sub || tokenUse !== "access" || !clientOk) return json(401, { erro: "não autenticado" });

    const rota = `${event.requestContext.http.method} ${event.rawPath}`;

    if (rota === "GET /config") {
      return json(200, { tetoPadraoUSDC: formatUsdc(deps.config.tetoPadrao), tetoMaximoUSDC: formatUsdc(deps.config.tetoMaximo), modo: deps.config.agentMode });
    }

    if (rota === "POST /tasks") {
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(event.body ?? "{}");
      } catch {
        return json(400, { erro: "JSON inválido" });
      }
      try {
        const pedido = String(body.pedido ?? "").slice(0, 2000);
        if (!pedido) throw new ErroValidacao("pedido obrigatório");
        const teto = resolverTeto(body.teto, deps.config);
        const parametros = body.parametros === undefined ? undefined : validarParametros(body.parametros);
        if (deps.config.agentMode === "rules" && !parametros) throw new ErroValidacao("modo rules exige parametros");
        const t = await deps.ledger.criarTarefa({ owner: sub, pedido, parametros, teto });
        await deps.dispararWorker(t.taskId);
        return json(202, { taskId: t.taskId, status: t.status, tetoUSDC: formatUsdc(t.teto) });
      } catch (e) {
        if (e instanceof ErroValidacao) return json(400, { erro: e.message });
        throw e;
      }
    }

    const m = rota.match(/^GET \/tasks\/([0-9a-f-]{36})$/);
    if (m) {
      const t = await deps.ledger.obter(m[1]);
      if (!t || t.owner !== sub) return json(404, { erro: "tarefa não encontrada" });
      return json(200, {
        ...t,
        tetoUSDC: formatUsdc(t.teto),
        gastoUSDC: formatUsdc(t.gasto),
        reservadoUSDC: formatUsdc(t.reservado),
        disponivelUSDC: formatUsdc(t.disponivel),
        eventos: await deps.ledger.eventos(t.taskId),
      });
    }

    return json(404, { erro: "rota não encontrada" });
  };
}
