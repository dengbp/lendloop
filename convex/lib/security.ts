/**
 * Bidirectional HMAC-SHA256 signing & replay-window verification for Convex <-> n8n webhooks.
 * Uses Web Crypto API so it runs identically in Convex edge runtime and Node 18+ tests.
 */

export const SIGNATURE_HEADER = "x-lendloop-signature";
export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const DEFAULT_MAX_SKEW_SECONDS = 300; // 5-minute replay protection window

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Constant-time hex string comparison to prevent timing side-channel attacks.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (cleanA.length !== cleanB.length || cleanA.length === 0) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < cleanA.length; i++) {
    diff |= cleanA.charCodeAt(i) ^ cleanB.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Computes HMAC-SHA256 over `${timestamp}.${payload}` and returns `sha256=<hex>`.
 */
export async function signWebhookPayload(
  payload: string,
  secret: string,
  timestampSeconds: number
): Promise<string> {
  if (!secret || secret.length < 16) {
    throw new Error("LENDLOOP_WEBHOOK_SECRET must be set (>= 16 chars)");
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const canonical = `${timestampSeconds}.${payload}`;
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(canonical));
  return `sha256=${toHex(signature)}`;
}

export interface VerificationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Verifies signature & timestamp freshness for inbound requests (e.g., n8n -> Convex HTTP).
 */
export async function verifyWebhookSignature(args: {
  payload: string;
  signatureHeader: string | null;
  timestampHeader: string | null;
  secret: string;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}): Promise<VerificationResult> {
  const {
    payload,
    signatureHeader,
    timestampHeader,
    secret,
    nowSeconds = Math.floor(Date.now() / 1000),
    maxSkewSeconds = DEFAULT_MAX_SKEW_SECONDS,
  } = args;

  if (!secret || secret.length < 16) {
    return { valid: false, reason: "Server webhook secret is not configured" };
  }
  if (!signatureHeader || !timestampHeader) {
    return { valid: false, reason: "Missing signature or timestamp header" };
  }

  const parsedTs = Number(timestampHeader);
  if (!Number.isFinite(parsedTs) || parsedTs <= 0) {
    return { valid: false, reason: "Invalid timestamp header" };
  }

  if (Math.abs(nowSeconds - parsedTs) > maxSkewSeconds) {
    return { valid: false, reason: "Timestamp outside allowed replay window" };
  }

  const expected = await signWebhookPayload(payload, secret, parsedTs);
  if (!timingSafeEqualHex(signatureHeader, expected)) {
    return { valid: false, reason: "Invalid HMAC signature" };
  }

  return { valid: true };
}
