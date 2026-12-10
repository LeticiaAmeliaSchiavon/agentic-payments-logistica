import serverless from "serverless-http";
import { createSellerApp } from "./app.js";

const app = createSellerApp({
  payTo: process.env.SELLER_PAY_TO as `0x${string}`,
  facilitatorUrl: process.env.FACILITATOR_URL,
});

// Sincroniza com o facilitador durante o INIT da Lambda (antes da primeira requisição).
// Se falhar aqui, o middleware tenta de novo na próxima requisição paga.
try {
  await app.locals.x402Pronto();
} catch (e) {
  console.warn(JSON.stringify({ evento: "FACILITADOR_INIT_FALHOU", erro: (e as Error).message }));
}

export const handler = serverless(app);
