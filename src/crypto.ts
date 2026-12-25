import type { AppConfig } from "./config";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlDecode(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  const padded = input
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function sha256Bytes(text: string): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return new Uint8Array(digest);
}

export async function sha256Base64Url(text: string): Promise<string> {
  const bytes = await sha256Bytes(text);
  return base64UrlEncode(bytes);
}

export async function timingSafeEqualStrings(
  left: string,
  right: string
): Promise<boolean> {
  const [leftDigest, rightDigest] = await Promise.all([
    sha256Bytes(left),
    sha256Bytes(right),
  ]);
  return crypto.subtle.timingSafeEqual(leftDigest, rightDigest);
}

async function importHmacKey(secretMaterial: string): Promise<CryptoKey> {
  const keyBytes = await sha256Bytes(secretMaterial);
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export function getClientRegistrationSecret(
  config: AppConfig,
  origin: string
): string {
  const pepper = config.tokenSigningSecret || "stateless-dcr-pepper-v1";
  return `dcr:${pepper}:${origin}`;
}

export function getAuthTokenSecret(config: AppConfig, origin: string): string {
  const pepper = config.tokenSigningSecret || "stateless-auth-pepper-v1";
  // ACCESS_PASSWORD を鍵導出に含めることで、Cloudflare側で合言葉を変更した瞬間に
  // 過去発行の認可コード・アクセストークン・リフレッシュトークンがすべて自動失効する。
  return `auth:${pepper}:${config.accessPassword}:${origin}`;
}

export async function signStatelessToken<T extends object>(
  prefix: string,
  payload: T,
  secretMaterial: string
): Promise<string> {
  const body = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${prefix}.${body}`;
  const key = await importHmacKey(secretMaterial);
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(signingInput)
  );
  const sig = base64UrlEncode(new Uint8Array(sigBuffer));
  return `${prefix}_${body}.${sig}`;
}

export async function verifyStatelessToken<T>(
  token: string,
  expectedPrefix: string,
  secretMaterial: string
): Promise<T | null> {
  const expectedStart = `${expectedPrefix}_`;
  if (!token.startsWith(expectedStart)) {
    return null;
  }
  const rest = token.slice(expectedStart.length);
  const dotIndex = rest.indexOf(".");
  if (dotIndex <= 0 || dotIndex === rest.length - 1) {
    return null;
  }

  const body = rest.slice(0, dotIndex);
  const sigPart = rest.slice(dotIndex + 1);
  const sigBytes = base64UrlDecode(sigPart);
  if (!sigBytes) {
    return null;
  }

  const signingInput = `${expectedPrefix}.${body}`;
  const key = await importHmacKey(secretMaterial);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    encoder.encode(signingInput)
  );
  if (!valid) {
    return null;
  }

  const bodyBytes = base64UrlDecode(body);
  if (!bodyBytes) {
    return null;
  }

  try {
    return JSON.parse(decoder.decode(bodyBytes)) as T;
  } catch {
    return null;
  }
}

const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

export async function verifyPkceS256(
  codeVerifier: string,
  expectedCodeChallenge: string
): Promise<boolean> {
  if (!PKCE_VERIFIER_PATTERN.test(codeVerifier)) {
    return false;
  }
  const computed = await sha256Base64Url(codeVerifier);
  return timingSafeEqualStrings(computed, expectedCodeChallenge);
}
