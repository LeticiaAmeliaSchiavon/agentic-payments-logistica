import { App } from "aws-cdk-lib";
import { AgenticPaymentsStack } from "../lib/agentic-payments-stack.js";

const app = new App();
const sellerPayTo = app.node.tryGetContext("sellerPayTo");

// Sem o endereço do seller não criamos a stack, mas o app continua válido.
// Assim `cdk bootstrap` funciona sem parâmetros; `cdk deploy` exige -c sellerPayTo=0x...
if (!sellerPayTo) {
  console.warn("Aviso: nenhuma stack definida. Para deploy use: npx cdk deploy -c sellerPayTo=0x...");
} else {
  if (!/^0x[0-9a-fA-F]{40}$/.test(sellerPayTo)) throw new Error(`sellerPayTo inválido: ${sellerPayTo}`);
  new AgenticPaymentsStack(app, "AgenticPaymentsX402", {
    env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? "us-east-1" },
    sellerPayTo,
    cliPrincipalArn: app.node.tryGetContext("cliPrincipalArn"),
    cdpSecretName: app.node.tryGetContext("cdpSecretName"),
    agentMode: app.node.tryGetContext("agentMode") ?? "llm",
    bedrockModelId: app.node.tryGetContext("bedrockModelId"),
  });
}
