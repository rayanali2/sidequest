import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Env } from "./env.js";
import { extractJsonDocuments, extractOutputText, parseJsonObject } from "./json.js";

export interface GrokRequest {
  prompt: string;
  schema: Record<string, unknown>;
  webSearch: boolean;
  timeoutMs: number;
  maxTurns: number;
}

export interface GrokRunner {
  complete(request: GrokRequest): Promise<unknown>;
}

export function parseGrokStdout(text: string): unknown {
  const docs = extractJsonDocuments(text);
  if (docs.length === 0) throw new Error("grok returned no JSON");
  const wrappers = docs.filter((doc) => {
    if (!doc || typeof doc !== "object") return false;
    const raw = doc as Record<string, unknown>;
    return "structuredOutput" in raw || "structured_output" in raw || raw.type === "result" || "is_error" in raw;
  });
  const picked = wrappers.at(-1) ?? docs.at(-1);
  const raw = picked as Record<string, unknown>;
  if (raw.structured_output && typeof raw.structured_output === "object") return raw.structured_output;
  if (raw.structuredOutput && typeof raw.structuredOutput === "object") return raw.structuredOutput;
  const body = typeof raw.text === "string" ? raw.text : typeof raw.result === "string" ? raw.result : extractOutputText(raw);
  if (body) {
    const inner = extractJsonDocuments(body);
    if (inner.length > 0) return inner[inner.length - 1];
  }
  if (raw.is_error === true) {
    throw new Error(typeof raw.result === "string" ? raw.result.slice(0, 240) : "grok reported an error");
  }
  if (!body) return raw;
  return parseJsonObject(body);
}

function killGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

export function grokCliRunner(env: Env): GrokRunner {
  return {
    complete(request: GrokRequest): Promise<unknown> {
      const args = [
        "-p",
        request.prompt,
        "--output-format",
        "json",
        "--json-schema",
        JSON.stringify(request.schema),
        "--no-memory",
        "--no-subagents",
        "--max-turns",
        String(request.maxTurns),
        "--permission-mode",
        "dontAsk",
        "--always-approve",
        "--cwd",
        tmpdir(),
        // Low effort answers in 10-15s with web search on; the default takes 35s to 2 minutes for the same lookup.
        "--reasoning-effort",
        "low",
      ];
      if (!request.webSearch) {
        args.push("--disable-web-search");
      }
      // A private leader socket keeps this subprocess off the interactive grok session.
      args.push("--leader-socket", path.join(tmpdir(), `oneaway-grok-${randomUUID()}.sock`), "--no-alt-screen");
      return new Promise((resolve, reject) => {
        const child = spawn(env.grokBin, args, { detached: true, stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        let err = "";
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn();
        };
        const timer = setTimeout(() => {
          killGroup(child.pid);
          finish(() => reject(new Error(`grok timed out after ${request.timeoutMs}ms`)));
        }, request.timeoutMs);
        child.stdout?.on("data", (chunk: Buffer) => {
          out += chunk.toString("utf8");
          if (out.length > 2_000_000) out = out.slice(-1_000_000);
        });
        child.stderr?.on("data", (chunk: Buffer) => {
          err += chunk.toString("utf8");
          if (err.length > 64_000) err = err.slice(-32_000);
        });
        child.on("error", (error) => finish(() => reject(error)));
        child.on("close", (code) => {
          finish(() => {
            if (code !== 0) {
              reject(new Error(`grok exited ${code}: ${(err || out).slice(-400)}`));
              return;
            }
            try {
              resolve(parseGrokStdout(out));
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              reject(new Error(`${message}; stdout=${out.slice(0, 240)}`));
            }
          });
        });
      });
    },
  };
}

export function defaultGrok(env: Env): GrokRunner {
  const cli = grokCliRunner(env);
  return {
    async complete(request: GrokRequest): Promise<unknown> {
      if (env.grokCli) {
        try {
          return await cli.complete(request);
        } catch (err) {
          if (!env.xaiApiKey) throw err;
        }
      } else if (!env.xaiApiKey) {
        throw new Error("Grok CLI is off and XAI_API_KEY is not set");
      }
      const response = await fetch(`${env.xaiBaseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.xaiApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: env.xaiModel,
          messages: [{ role: "user", content: request.prompt }],
          response_format: { type: "json_object" },
        }),
        signal: AbortSignal.timeout(request.timeoutMs),
      });
      const raw: unknown = await response.json();
      if (!response.ok) throw new Error(`xAI chat failed with HTTP ${response.status}`);
      return parseJsonObject(extractOutputText(raw));
    },
  };
}
