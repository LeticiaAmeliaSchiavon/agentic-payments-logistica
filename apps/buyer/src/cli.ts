import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import { KMSClient } from "@aws-sdk/client-kms";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { loadConfig } from "./config.js";
import { InMemoryLedger } from "./ledger.js";
import { createKmsSigner } from "./kms-signer.js";
import { executarTarefa, resolverTeto, validarParametros } from "./tasks.js";
import { formatUsdc } from "./money.js";

/**
 * CLI do buyer. O teto vem da flag --teto (fora do chat). Exemplos:
 *   npm run cli -w apps/buyer -- --teto 0.05 --params ../../docs/cenarios/compra-util.json
 *   npm run cli -w apps/buyer -- --teto 0.03 --params ../../docs/cenarios/compra-util.json
 *   npm run cli -w apps/buyer -- --modo llm --teto 0.05 "Preciso entregar até sexta 12h..."
 * Assinatura sempre via KMS (credenciais AWS da role de pagamento).
 */
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { teto: { type: "string" }, params: { type: "string" }, modo: { type: "string" } },
});

const config = loadConfig({ ...process.env, ...(values.modo ? { AGENT_MODE: values.modo } : {}) });
if (!config.kmsKeyId) throw new Error("Defina KMS_KEY_ID (id/alias da chave KMS da carteira)");

const teto = resolverTeto(values.teto, config);
const parametros = values.params ? validarParametros(JSON.parse(readFileSync(values.params, "utf8"))) : undefined;
const pedido = positionals.join(" ") || "Escolha a transportadora para os parâmetros informados.";

const ledger = new InMemoryLedger();
const signer = await createKmsSigner(new KMSClient({}), config.kmsKeyId);
const t = await ledger.criarTarefa({ owner: "cli", pedido, parametros, teto });
console.log(`Carteira (KMS): ${signer.address} · teto ${formatUsdc(teto)} USDC · modo ${config.agentMode}`);

const r = await executarTarefa({ taskId: t.taskId, config, ledger, signer, bedrock: new BedrockRuntimeClient({}) });
console.log(JSON.stringify({ resultado: r, eventos: await ledger.eventos(t.taskId) }, null, 2));
