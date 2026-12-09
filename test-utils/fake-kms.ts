import { secp256k1 } from "@noble/curves/secp256k1.js";
import { GetPublicKeyCommand, SignCommand } from "@aws-sdk/client-kms";

/**
 * KMS falso para testes: gera uma chave secp256k1 em memória e responde como o KMS
 * (SPKI DER para GetPublicKey, assinatura DER para Sign com MessageType DIGEST).
 * Conta quantas vezes Sign foi chamado, para provar bloqueios ANTES da assinatura.
 */
export function createFakeKms() {
  const priv = secp256k1.utils.randomSecretKey();
  const pubUncompressed = secp256k1.getPublicKey(priv, false);
  const spkiPrefix = Buffer.from("3056301006072a8648ce3d020106052b8104000a034200", "hex");
  const spki = new Uint8Array(Buffer.concat([spkiPrefix, Buffer.from(pubUncompressed)]));
  const state = { signCalls: 0 };

  return {
    state,
    async send(cmd: unknown): Promise<any> {
      if (cmd instanceof GetPublicKeyCommand) {
        return { KeySpec: "ECC_SECG_P256K1", KeyUsage: "SIGN_VERIFY", PublicKey: spki };
      }
      if (cmd instanceof SignCommand) {
        state.signCalls++;
        const { Message, MessageType } = cmd.input;
        if (MessageType !== "DIGEST") throw new Error("fake KMS: esperado DIGEST");
        // lowS:false imita o KMS, que pode devolver s alto
        const sig = secp256k1.sign(Message as Uint8Array, priv, { prehash: false, lowS: false });
        return { Signature: sig.toBytes("der") };
      }
      throw new Error("fake KMS: comando não suportado");
    },
  };
}
