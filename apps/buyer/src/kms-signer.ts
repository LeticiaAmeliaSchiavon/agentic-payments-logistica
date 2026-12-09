import { GetPublicKeyCommand, SignCommand, type KMSClient } from "@aws-sdk/client-kms";
import {
  hashTypedData,
  keccak256,
  recoverAddress,
  serializeSignature,
  toHex,
  type Hex,
  type TypedDataDefinition,
} from "viem";

/**
 * Carteira do buyer em AWS KMS (KeySpec ECC_SECG_P256K1, KeyUsage SIGN_VERIFY).
 * A chave privada nunca sai do HSM do KMS: só enviamos o digest e recebemos a assinatura.
 * Cada chamada kms:Sign fica registrada no CloudTrail (auditoria).
 */

const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

/** Lê um inteiro DER (tag 0x02) a partir de `offset`. */
function lerInteiroDer(der: Uint8Array, offset: number): { valor: bigint; proximo: number } {
  if (der[offset] !== 0x02) throw new Error("DER inválido: esperado INTEGER");
  const len = der[offset + 1];
  const bytes = der.slice(offset + 2, offset + 2 + len);
  return { valor: BigInt(toHex(bytes)), proximo: offset + 2 + len };
}

/** Converte a assinatura DER do KMS em (r, s), com s normalizado (low-s, EIP-2). */
export function derParaRS(der: Uint8Array): { r: bigint; s: bigint } {
  if (der[0] !== 0x30) throw new Error("DER inválido: esperado SEQUENCE");
  const inicio = der[1] & 0x80 ? 2 + (der[1] & 0x7f) : 2;
  const r = lerInteiroDer(der, inicio);
  const s = lerInteiroDer(der, r.proximo);
  const sNorm = s.valor > SECP256K1_N / 2n ? SECP256K1_N - s.valor : s.valor;
  return { r: r.valor, s: sNorm };
}

/** Extrai o endereço Ethereum da chave pública SPKI (DER) devolvida pelo KMS. */
export function spkiParaEndereco(spki: Uint8Array): `0x${string}` {
  // Os últimos 65 bytes são o ponto não comprimido: 0x04 || X || Y
  const ponto = spki.slice(spki.length - 65);
  if (ponto[0] !== 0x04) throw new Error("Chave pública não está no formato não comprimido");
  const hash = keccak256(ponto.slice(1));
  return `0x${hash.slice(-40)}`;
}

/** Monta (r, s, v) testando qual yParity recupera o endereço esperado. */
export async function assinaturaEthereum(digest: Hex, der: Uint8Array, endereco: string): Promise<Hex> {
  const { r, s } = derParaRS(der);
  const rHex = toHex(r, { size: 32 });
  const sHex = toHex(s, { size: 32 });
  for (const yParity of [0, 1] as const) {
    const sig = serializeSignature({ r: rHex, s: sHex, yParity });
    const recuperado = await recoverAddress({ hash: digest, signature: sig });
    if (recuperado.toLowerCase() === endereco.toLowerCase()) return sig;
  }
  throw new Error("Não foi possível recuperar o endereço a partir da assinatura do KMS");
}

export interface KmsSigner {
  readonly address: `0x${string}`;
  signTypedData(args: {
    domain: Record<string, unknown>;
    types: Record<string, unknown>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<Hex>;
}

export async function createKmsSigner(kms: Pick<KMSClient, "send">, keyId: string): Promise<KmsSigner> {
  const pub = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }));
  if (pub.KeySpec !== "ECC_SECG_P256K1") throw new Error(`KeySpec ${pub.KeySpec} não é ECC_SECG_P256K1`);
  if (!pub.PublicKey) throw new Error("KMS não retornou a chave pública");
  const address = spkiParaEndereco(pub.PublicKey);

  const assinarDigest = async (digest: Hex): Promise<Hex> => {
    const out = await kms.send(
      new SignCommand({
        KeyId: keyId,
        Message: Buffer.from(digest.slice(2), "hex"),
        MessageType: "DIGEST",
        SigningAlgorithm: "ECDSA_SHA_256",
      }),
    );
    if (!out.Signature) throw new Error("KMS não retornou assinatura");
    return assinaturaEthereum(digest, out.Signature, address);
  };

  return {
    address,
    async signTypedData(args) {
      const digest = hashTypedData(args as unknown as TypedDataDefinition);
      return assinarDigest(digest);
    },
  };
}
