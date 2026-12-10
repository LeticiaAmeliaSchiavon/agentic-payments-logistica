import { GetSecretValueCommand, type SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { HTTPFacilitatorClient, type FacilitatorClient } from "@x402/core/server";
import { createFacilitatorConfig } from "@coinbase/x402";

/**
 * Escolhe o facilitador x402.
 *
 * - CDP (Coinbase), recomendado: usado quando CDP_SECRET_NAME aponta para um segredo do
 *   AWS Secrets Manager no formato {"id": "...", "privateKey": "..."} (o JSON baixado do portal CDP).
 *   A chave é lida em tempo de execução e nunca vai para variável de ambiente, arquivo ou log.
 * - x402.org: facilitador público de testes, sem cadastro (sem garantia de gás na carteira dele).
 */
export const URL_X402_ORG = "https://x402.org/facilitator";

export interface EscolhaFacilitador {
  tipo: "cdp" | "x402.org";
  client: FacilitatorClient;
}

export async function criarFacilitador(opts: {
  cdpSecretName?: string;
  facilitatorUrl?: string;
  secrets?: Pick<SecretsManagerClient, "send">;
}): Promise<EscolhaFacilitador> {
  if (!opts.cdpSecretName) {
    return { tipo: "x402.org", client: new HTTPFacilitatorClient({ url: opts.facilitatorUrl ?? URL_X402_ORG, timeoutMs: 10_000 }) };
  }
  if (!opts.secrets) throw new Error("Secrets Manager não configurado");
  const out = await opts.secrets.send(new GetSecretValueCommand({ SecretId: opts.cdpSecretName }));
  let chave: { id?: unknown; privateKey?: unknown };
  try {
    chave = JSON.parse(out.SecretString ?? "");
  } catch {
    throw new Error(`Segredo ${opts.cdpSecretName} não é um JSON válido`);
  }
  if (typeof chave.id !== "string" || typeof chave.privateKey !== "string") {
    throw new Error(`Segredo ${opts.cdpSecretName} precisa dos campos "id" e "privateKey"`);
  }
  // Liquidação inclui esperar a confirmação on-chain: timeout maior que o do x402.org,
  // mas abaixo do limite de 30 s do API Gateway.
  return { tipo: "cdp", client: new HTTPFacilitatorClient({ ...createFacilitatorConfig(chave.id, chave.privateKey), timeoutMs: 25_000 }) };
}
