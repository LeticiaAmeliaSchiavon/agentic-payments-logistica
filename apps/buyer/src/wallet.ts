import { KMSClient } from "@aws-sdk/client-kms";
import { createKmsSigner } from "./kms-signer.js";

/** Mostra o endereço público da carteira KMS (para colar no faucet da Circle). */
const keyId = process.env.KMS_KEY_ID;
if (!keyId) throw new Error("Defina KMS_KEY_ID");
const s = await createKmsSigner(new KMSClient({}), keyId);
console.log(`Endereço do buyer (Base Sepolia): ${s.address}`);
console.log(`Saldo: https://sepolia.basescan.org/address/${s.address}`);
