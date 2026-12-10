import serverless from "serverless-http";
import { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { createSellerApp } from "./app.js";
import { criarFacilitador } from "./facilitador.js";

// Durante o INIT da Lambda: escolhe o facilitador (CDP via Secrets Manager, ou x402.org)
// e sincroniza com ele antes da primeira requisição.
const { tipo, client } = await criarFacilitador({
  cdpSecretName: process.env.CDP_SECRET_NAME,
  facilitatorUrl: process.env.FACILITATOR_URL,
  secrets: new SecretsManagerClient({}),
});
console.log(JSON.stringify({ evento: "FACILITADOR", tipo }));

const app = createSellerApp({ payTo: process.env.SELLER_PAY_TO as `0x${string}`, facilitator: client });

try {
  await app.locals.x402Pronto();
} catch (e) {
  console.warn(JSON.stringify({ evento: "FACILITADOR_INIT_FALHOU", tipo, erro: (e as Error).message }));
}

export const handler = serverless(app);
