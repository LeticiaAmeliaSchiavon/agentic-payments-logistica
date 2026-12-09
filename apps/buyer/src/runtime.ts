import { KMSClient } from "@aws-sdk/client-kms";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { loadConfig } from "./config.js";
import { DynamoLedger, InMemoryLedger, type Ledger } from "./ledger.js";
import { createKmsSigner, type KmsSigner } from "./kms-signer.js";

/** Dependências reais (AWS). Criadas uma vez por container Lambda. */
export const config = loadConfig();

export const ledger: Ledger = config.tasksTable
  ? new DynamoLedger(DynamoDBDocumentClient.from(new DynamoDBClient({})), config.tasksTable)
  : new InMemoryLedger();

let signerCache: Promise<KmsSigner> | undefined;
export function getSigner(): Promise<KmsSigner> {
  if (!config.kmsKeyId) throw new Error("KMS_KEY_ID não definido");
  signerCache ??= createKmsSigner(new KMSClient({}), config.kmsKeyId);
  return signerCache;
}

export const bedrock = new BedrockRuntimeClient({});
