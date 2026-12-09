import { parseUsdc } from "./money.js";

/**
 * Configuração do buyer. Só valores públicos ou identificadores vêm do ambiente.
 * A chave privada NUNCA está aqui: a carteira é uma chave AWS KMS (assinatura remota).
 */
export interface BuyerConfig {
  sellerBaseUrl: string;
  network: string;
  /** Allowlist: contrato USDC aceito (Base Sepolia). */
  usdcAsset: string;
  /** Allowlist: endereço do seller que pode receber. */
  sellerPayTo: string;
  /** Preço esperado por rota, em micro-USDC. Qualquer divergência bloqueia o pagamento. */
  precosEsperados: Record<string, number>;
  tetoPadrao: number;
  tetoMaximo: number;
  kmsKeyId?: string;
  tasksTable?: string;
  bedrockModelId: string;
  agentMode: "rules" | "llm";
}

/** USDC na Base Sepolia (Circle). Confira em https://developers.circle.com/stablecoins/usdc-contract-addresses */
export const USDC_BASE_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

export const PRECOS_PADRAO: Record<string, number> = {
  "/rede-economica/cotacoes": parseUsdc("0.01"),
  "/rede-expressa/cotacoes": parseUsdc("0.03"),
  "/historico/pontualidade": parseUsdc("0.02"),
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BuyerConfig {
  const obrig = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`Variável ${k} não definida`);
    return v;
  };
  const tetoMaximo = parseUsdc(env.BUDGET_MAX_USDC ?? "0.10");
  const tetoPadrao = parseUsdc(env.BUDGET_DEFAULT_USDC ?? "0.05");
  if (tetoPadrao > tetoMaximo) throw new Error("BUDGET_DEFAULT_USDC maior que BUDGET_MAX_USDC");
  return {
    sellerBaseUrl: obrig("SELLER_BASE_URL").replace(/\/$/, ""),
    network: env.X402_NETWORK ?? "eip155:84532",
    usdcAsset: (env.USDC_ASSET ?? USDC_BASE_SEPOLIA).toLowerCase(),
    sellerPayTo: obrig("SELLER_PAY_TO").toLowerCase(),
    precosEsperados: PRECOS_PADRAO,
    tetoPadrao,
    tetoMaximo,
    kmsKeyId: env.KMS_KEY_ID,
    tasksTable: env.TASKS_TABLE,
    bedrockModelId: env.BEDROCK_MODEL_ID ?? "us.anthropic.claude-haiku-4-5-20251001-v1:0",
    agentMode: env.AGENT_MODE === "llm" ? "llm" : "rules",
  };
}
