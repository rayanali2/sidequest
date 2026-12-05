import { createHash, timingSafeEqual } from "node:crypto";
import { backendMode } from "@/lib/backend";

/**
 * The operator's page and its routes answer only to the code in ONEAWAY_OPERATOR_CODE, read at run time on the server.
 * With no code set the feature does not exist (every request is a 404), and it never exists on the Django backend.
 * The whole web server can be reachable through a tunnel, so the code is the only thing that keeps a stranger out of the contacts.
 */
export function operatorCode(): string {
  return process.env.ONEAWAY_OPERATOR_CODE?.trim() ?? "";
}

export function operatorOk(given: unknown): boolean {
  const code = operatorCode();
  if (!code || backendMode() !== "agent" || typeof given !== "string" || !given) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(code), digest(given));
}
