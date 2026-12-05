import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Env } from "./env.js";

/** Server-side only. These lines are not copied into quest events. */
export function logServer(env: Env, questId: string, message: string): void {
  const line = `${new Date().toISOString()} quest=${questId} ${message}`;
  console.error(line);
  try {
    mkdirSync(path.dirname(env.demoLogPath), { recursive: true });
    appendFileSync(env.demoLogPath, `${line}\n`);
  } catch {
    /* a log failure must not stop the demo */
  }
}
