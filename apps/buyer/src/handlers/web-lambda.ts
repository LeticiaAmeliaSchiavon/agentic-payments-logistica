import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
// Empacotado como texto pelo esbuild (loader ".html": "text"). Página única, sem dependências.
import pagina from "../../../web/index.html";

/**
 * Serve o frontend estático pelo API Gateway.
 * Usamos Lambda em vez de S3 + CloudFront porque a conta do curso bloqueia
 * CloudFront por Service Control Policy. A página é pública; as ações exigem login no Cognito.
 */
const seguranca = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000",
};

export const handler = async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> => {
  const caminho = event.rawPath;
  if (caminho === "/config.json") {
    return {
      statusCode: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store", ...seguranca },
      body: JSON.stringify({
        region: process.env.COGNITO_REGION,
        userPoolClientId: process.env.USER_POOL_CLIENT_ID,
        buyerApiUrl: process.env.BUYER_API_URL,
        sellerApiUrl: process.env.SELLER_API_URL,
      }),
    };
  }
  if (caminho === "/" || caminho === "/index.html") {
    return {
      statusCode: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", ...seguranca },
      body: pagina,
    };
  }
  return { statusCode: 404, headers: { "content-type": "text/plain" }, body: "não encontrado" };
};
