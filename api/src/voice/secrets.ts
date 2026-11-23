import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Credenciais guardadas no banco ficam CRIPTOGRAFADAS (AES-256-GCM) com a chave APP_SECRET, que nao vai para o banco.
 * Quem so tem acesso ao banco nao le a chave privada. Gere um segredo forte: openssl rand -base64 32
 */
export interface Sealed { v: 1; iv: string; tag: string; data: string }

const keyOf = (secret: string) => createHash("sha256").update(secret).digest();

export function seal(value: unknown, secret: string): Sealed {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyOf(secret), iv);
  const data = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return { v: 1, iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}

export function unseal<T>(s: Sealed, secret: string): T {
  const d = createDecipheriv("aes-256-gcm", keyOf(secret), Buffer.from(s.iv, "base64"));
  d.setAuthTag(Buffer.from(s.tag, "base64"));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(s.data, "base64")), d.final()]).toString("utf8")) as T;
}
