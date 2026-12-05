import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

export interface InvitePayload {
  qid: string;
  exp: number;
  nonce: string;
}

export type InviteCheck =
  | { ok: true; payload: InvitePayload }
  | { ok: false; error: string };

function b64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function signInvite(secret: string, questId: string, expMs: number): string {
  const payload: InvitePayload = {
    qid: questId,
    exp: expMs,
    nonce: randomBytes(8).toString("hex"),
  };
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = createHmac("sha256", secret).update(body).digest();
  return `${body}.${b64url(sig)}`;
}

export function verifyInvite(secret: string, token: string, nowMs: number): InviteCheck {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, error: "malformed token" };
  }
  const [body, sig] = parts;
  const expected = createHmac("sha256", secret).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) {
    return { ok: false, error: "bad signature" };
  }
  let payload: InvitePayload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as InvitePayload;
  } catch {
    return { ok: false, error: "malformed payload" };
  }
  if (!payload || typeof payload.qid !== "string" || typeof payload.exp !== "number") {
    return { ok: false, error: "malformed payload" };
  }
  if (nowMs >= payload.exp) {
    return { ok: false, error: "expired" };
  }
  return { ok: true, payload };
}

export function readInvitePayload(token: string): InvitePayload | null {
  const body = token.split(".")[0];
  if (!body) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as InvitePayload;
    if (!payload || typeof payload.qid !== "string") return null;
    return payload;
  } catch {
    return null;
  }
}

export function newPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function pinsMatch(stored: string, given: string): boolean {
  const a = Buffer.from(stored);
  const b = Buffer.from(given);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function tokensMatch(stored: string, given: string): boolean {
  return pinsMatch(stored, given);
}
