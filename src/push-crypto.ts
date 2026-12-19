/**
 * Web Push payload encryption (RFC 8291 aes128gcm) and VAPID authentication (RFC 8292).
 * Pure WebCrypto implementation with zero dependencies: runs identically in Cloudflare Workers
 * and Node 24+.
 */

export function base64UrlEncode(input: Uint8Array | ArrayBuffer): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(str: string): Uint8Array {
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4 !== 0) base64 += "=";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data as BufferSource));
}

async function deriveContentKeys(opts: {
  salt: Uint8Array;
  ecdhSecret: Uint8Array;
  uaPublicBytes: Uint8Array;
  asPublicBytes: Uint8Array;
  authSecretBytes: Uint8Array;
}): Promise<{ cek: Uint8Array; nonce: Uint8Array }> {
  const prkKey = await hmacSha256(opts.authSecretBytes, opts.ecdhSecret);
  const infoPrefix = new TextEncoder().encode("WebPush: info\0");
  const ikmInput = new Uint8Array(infoPrefix.length + opts.uaPublicBytes.length + opts.asPublicBytes.length + 1);
  ikmInput.set(infoPrefix, 0);
  ikmInput.set(opts.uaPublicBytes, infoPrefix.length);
  ikmInput.set(opts.asPublicBytes, infoPrefix.length + opts.uaPublicBytes.length);
  ikmInput[ikmInput.length - 1] = 0x01;
  const ikm = await hmacSha256(prkKey, ikmInput);

  const prk = await hmacSha256(opts.salt, ikm);

  const cekPrefix = new TextEncoder().encode("Content-Encoding: aes128gcm\0");
  const cekInfo = new Uint8Array(cekPrefix.length + 1);
  cekInfo.set(cekPrefix, 0);
  cekInfo[cekInfo.length - 1] = 0x01;
  const cek = (await hmacSha256(prk, cekInfo)).slice(0, 16);

  const noncePrefix = new TextEncoder().encode("Content-Encoding: nonce\0");
  const nonceInfo = new Uint8Array(noncePrefix.length + 1);
  nonceInfo.set(noncePrefix, 0);
  nonceInfo[nonceInfo.length - 1] = 0x01;
  const nonce = (await hmacSha256(prk, nonceInfo)).slice(0, 12);

  return { cek, nonce };
}

export type EncryptOptions = {
  plaintext: string | Uint8Array;
  uaPublicKey: string | Uint8Array;
  authSecret: string | Uint8Array;
  serverKeys?: {
    privateKey: CryptoKey;
    publicKeyRaw: Uint8Array;
  };
  salt?: Uint8Array;
  rs?: number;
};

/** Encrypt a push payload per RFC 8291 (`aes128gcm` content coding). */
export async function encryptPushPayload(opts: EncryptOptions): Promise<Uint8Array> {
  const plaintextBytes = typeof opts.plaintext === "string" ? new TextEncoder().encode(opts.plaintext) : opts.plaintext;
  const uaPublicBytes = typeof opts.uaPublicKey === "string" ? base64UrlDecode(opts.uaPublicKey) : opts.uaPublicKey;
  const authSecretBytes = typeof opts.authSecret === "string" ? base64UrlDecode(opts.authSecret) : opts.authSecret;
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const rs = opts.rs ?? 4096;

  let asPrivateKey: CryptoKey;
  let asPublicBytes: Uint8Array;
  if (opts.serverKeys) {
    asPrivateKey = opts.serverKeys.privateKey;
    asPublicBytes = opts.serverKeys.publicKeyRaw;
  } else {
    const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    asPrivateKey = kp.privateKey;
    asPublicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  }

  const uaKey = await crypto.subtle.importKey("raw", uaPublicBytes as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivateKey, 256));
  const { cek, nonce } = await deriveContentKeys({ salt, ecdhSecret, uaPublicBytes, asPublicBytes, authSecretBytes });

  const padded = new Uint8Array(plaintextBytes.length + 1);
  padded.set(plaintextBytes, 0);
  padded[plaintextBytes.length] = 0x02;

  const cryptoCek = await crypto.subtle.importKey("raw", cek as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, cryptoCek, padded as BufferSource));

  const header = new Uint8Array(16 + 4 + 1 + asPublicBytes.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, rs, false);
  header[20] = asPublicBytes.length;
  header.set(asPublicBytes, 21);

  const payload = new Uint8Array(header.length + ciphertext.length);
  payload.set(header, 0);
  payload.set(ciphertext, header.length);
  return payload;
}

/** Decrypt an RFC 8291 `aes128gcm` push payload (for tests and verification). */
export async function decryptPushPayload(opts: {
  payload: Uint8Array;
  uaPrivateKey: CryptoKey;
  uaPublicKey: Uint8Array | string;
  authSecret: Uint8Array | string;
}): Promise<Uint8Array> {
  if (opts.payload.length < 86) throw new Error("Payload too short for RFC 8188 header.");
  const salt = opts.payload.slice(0, 16);
  const idlen = opts.payload[20]!;
  const asPublicBytes = opts.payload.slice(21, 21 + idlen);
  const ciphertext = opts.payload.slice(21 + idlen);
  const uaPublicBytes = typeof opts.uaPublicKey === "string" ? base64UrlDecode(opts.uaPublicKey) : opts.uaPublicKey;
  const authSecretBytes = typeof opts.authSecret === "string" ? base64UrlDecode(opts.authSecret) : opts.authSecret;

  const asKey = await crypto.subtle.importKey("raw", asPublicBytes as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, opts.uaPrivateKey, 256));
  const { cek, nonce } = await deriveContentKeys({ salt, ecdhSecret, uaPublicBytes, asPublicBytes, authSecretBytes });

  const cryptoCek = await crypto.subtle.importKey("raw", cek as BufferSource, { name: "AES-GCM" }, false, ["decrypt"]);
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce as BufferSource }, cryptoCek, ciphertext as BufferSource));

  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0x00) end--;
  if (end < 0 || padded[end] !== 0x02) throw new Error("Invalid padding delimiter in decrypted record.");
  return padded.slice(0, end);
}

/** Generate a VAPID P-256 ECDSA keypair as base64url strings (`publicKey`: uncompressed point, `privateKey`: JWK `d`). */
export async function generateVapidKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { publicKey: base64UrlEncode(rawPub), privateKey: jwk.d! };
}

/** Create VAPID Authorization and Crypto-Key headers (RFC 8292) using an ES256 JWT. */
export async function createVapidAuthHeader(opts: {
  endpoint: string;
  subject: string;
  vapidPrivateKey: string;
  vapidPublicKey: string;
  now?: number;
}): Promise<{ authorization: string; cryptoKey: string }> {
  const nowSec = Math.floor((opts.now ?? Date.now()) / 1000);
  const url = new URL(opts.endpoint);
  const audience = `${url.protocol}//${url.host}`;

  const headerB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ aud: audience, exp: nowSec + 12 * 3600, sub: opts.subject })));
  const unsigned = `${headerB64}.${payloadB64}`;

  const pubBytes = base64UrlDecode(opts.vapidPublicKey);
  const privJwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    d: opts.vapidPrivateKey,
    x: base64UrlEncode(pubBytes.slice(1, 33)),
    y: base64UrlEncode(pubBytes.slice(33, 65)),
  };

  const privateKey = await crypto.subtle.importKey("jwk", privJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${base64UrlEncode(sig)}`;

  return {
    authorization: `vapid t=${jwt}, k=${opts.vapidPublicKey}`,
    cryptoKey: `p256ecdsa=${opts.vapidPublicKey}`,
  };
}
