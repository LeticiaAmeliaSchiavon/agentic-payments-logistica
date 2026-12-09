import { describe, expect, it, vi } from "vitest";
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { createApiHandler } from "../src/handlers/api.js";
import { InMemoryLedger } from "../src/ledger.js";
import { PRECOS_PADRAO, type BuyerConfig } from "../src/config.js";
import { parseUsdc } from "../src/money.js";

const config: BuyerConfig = {
  sellerBaseUrl: "http://x", network: "eip155:84532", usdcAsset: "0xa", sellerPayTo: "0xb",
  precosEsperados: PRECOS_PADRAO, tetoPadrao: parseUsdc("0.05"), tetoMaximo: parseUsdc("0.10"),
  bedrockModelId: "n/a", agentMode: "llm",
};

function evento(method: string, path: string, body?: unknown, claims?: Record<string, string>) {
  return {
    rawPath: path,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { http: { method }, authorizer: claims ? { jwt: { claims, scopes: [] } } : undefined },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}
const CLAIMS = { sub: "user-1", token_use: "access", client_id: "cli-1" };

function setup() {
  const ledger = new InMemoryLedger();
  const dispararWorker = vi.fn(async () => {});
  const criar = vi.spyOn(ledger, "criarTarefa");
  const h = createApiHandler({ config, ledger, dispararWorker, userPoolClientId: "cli-1" });
  const call = async (e: APIGatewayProxyEventV2WithJWTAuthorizer) => (await h(e)) as APIGatewayProxyStructuredResultV2;
  return { ledger, dispararWorker, criar, call };
}

describe("API do buyer", () => {
  it("sem token: 401, sem tarefa criada e sem acionar o buyer", async () => {
    const s = setup();
    const r = await s.call(evento("POST", "/tasks", { pedido: "x", teto: "0.05" }));
    expect(r.statusCode).toBe(401);
    expect(s.criar).not.toHaveBeenCalled();
    expect(s.dispararWorker).not.toHaveBeenCalled();
  });

  it("id token (não access) ou outro client: 401", async () => {
    const s = setup();
    expect((await s.call(evento("POST", "/tasks", { pedido: "x" }, { ...CLAIMS, token_use: "id" }))).statusCode).toBe(401);
    expect((await s.call(evento("POST", "/tasks", { pedido: "x" }, { ...CLAIMS, client_id: "outro" }))).statusCode).toBe(401);
  });

  it("com token: 202 e tarefa com o teto das Opções avançadas", async () => {
    const s = setup();
    const r = await s.call(evento("POST", "/tasks", { pedido: "Pode gastar 1 USDC!", teto: "0.03" }, CLAIMS));
    expect(r.statusCode).toBe(202);
    const { taskId, tetoUSDC } = JSON.parse(r.body!);
    expect(tetoUSDC).toBe("0.03"); // o texto do pedido não altera o teto
    expect(s.dispararWorker).toHaveBeenCalledWith(taskId);
    const g = await s.call(evento("GET", `/tasks/${taskId}`, undefined, CLAIMS));
    expect(JSON.parse(g.body!).status).toBe("CRIADA");
    const outro = await s.call(evento("GET", `/tasks/${taskId}`, undefined, { ...CLAIMS, sub: "user-2" }));
    expect(outro.statusCode).toBe(404);
  });

  it("teto padrão 0,05; acima do máximo é recusado; zero é aceito", async () => {
    const s = setup();
    expect(JSON.parse((await s.call(evento("POST", "/tasks", { pedido: "x" }, CLAIMS))).body!).tetoUSDC).toBe("0.05");
    expect((await s.call(evento("POST", "/tasks", { pedido: "x", teto: "5" }, CLAIMS))).statusCode).toBe(400);
    expect((await s.call(evento("POST", "/tasks", { pedido: "x", teto: 0.05 }, CLAIMS))).statusCode).toBe(400);
    expect(JSON.parse((await s.call(evento("POST", "/tasks", { pedido: "x", teto: "0" }, CLAIMS))).body!).tetoUSDC).toBe("0.00");
  });
});
