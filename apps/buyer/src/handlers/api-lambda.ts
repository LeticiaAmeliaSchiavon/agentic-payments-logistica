import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { config, ledger } from "../runtime.js";
import { createApiHandler } from "./api.js";

const lambda = new LambdaClient({});

export const handler = createApiHandler({
  config,
  ledger,
  userPoolClientId: process.env.USER_POOL_CLIENT_ID,
  dispararWorker: async (taskId) => {
    await lambda.send(
      new InvokeCommand({
        FunctionName: process.env.WORKER_FUNCTION_NAME!,
        InvocationType: "Event",
        Payload: Buffer.from(JSON.stringify({ taskId })),
      }),
    );
  },
});
