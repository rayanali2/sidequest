import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { createQuest, getQuest, inviteSecret, listEvents, mustGetQuest, openDatabase } from "./db.js";
import { loadEnv, type Env } from "./env.js";
import { startHumanSweeper } from "./human.js";
import { lanIPv4 } from "./lan.js";
import { majorToCents } from "./money.js";
import { agentRoot } from "./paths.js";
import { resumeIncomplete, runPipeline } from "./pipeline.js";
import { recordDemo } from "./record.js";
import { resetDemo } from "./reset.js";
import { loadScenario } from "./scenario.js";
import { createApp } from "./server.js";
import { questResource } from "./view.js";

function loadDotEnv(filePath: string): void {
  if (!existsSync(filePath)) return;
  for (const line of readFileSync(filePath, "utf8").split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0 || index + 1 >= args.length) return undefined;
  return args[index + 1];
}

function usage(): string {
  return [
    "oneaway serve [--port N]",
    "oneaway demo",
    "oneaway record-demo",
    "oneaway reset",
    "oneaway run --text TEXT --place PLACE --time TIME --reward 20 [--currency CAD] [--dry-run]",
    "oneaway run --dry-run",
  ].join("\n");
}

function listen(server: ReturnType<typeof createServer>, port: number, host: string): Promise<void> {
  return new Promise((resolve) => {
    server.listen(port, host, () => resolve());
  });
}

async function main(): Promise<void> {
  loadDotEnv(path.join(agentRoot, ".env"));
  const args = process.argv.slice(2);
  const known = new Set(["serve", "run", "demo", "record-demo", "reset"]);
  const head = args[0] ?? "";
  const command = known.has(head) ? head : args.includes("--dry-run") ? "run" : "serve";
  const rest = known.has(head) ? args.slice(1) : args;
  const dryRun = rest.includes("--dry-run");
  const portFlag = flag(rest, "--port");
  const env: Env = loadEnv(portFlag ? { port: Number(portFlag) } : {});
  if (command === "reset") {
    // A running agent clears its own rows. Otherwise open the file directly.
    try {
      const response = await fetch(`http://127.0.0.1:${env.port}/demo/reset`, {
        method: "POST",
        signal: AbortSignal.timeout(4000),
      });
      if (response.ok) {
        process.stdout.write(`Reset the running agent: ${JSON.stringify(((await response.json()) as { reset: unknown }).reset)}\n`);
        return;
      }
    } catch {
      /* no agent is listening, so reset the file */
    }
    const direct = openDatabase(env.sqlitePath);
    process.stdout.write(`Reset ${env.sqlitePath}: ${JSON.stringify(resetDemo(direct, env))}\n`);
    return;
  }
  const db = openDatabase(env.sqlitePath);
  const secret = inviteSecret(db, env.inviteSecret);

  if (command === "serve" || command === "demo" || command === "record-demo") {
    const scenario = loadScenario(env.scenarioPath);
    if (command === "record-demo") {
      await recordDemo(env, scenario);
      process.stdout.write(`Recorded ${env.fixturePath}\n`);
      return;
    }
    if (command === "demo") {
      const host = lanIPv4();
      env.publicBaseUrl = `http://${host}:${env.port}`;
      const server = createApp(db, env, scenario);
      await listen(server, env.port, "0.0.0.0");
      startHumanSweeper(db, env);
      process.stdout.write(`OneAway\nYou're closer than you think.\n${env.publicBaseUrl}\nMode: ${env.demoMode}\n`);
      const quest = createQuest(
        db,
        {
          text: scenario.ask.text,
          place: scenario.ask.place,
          time: scenario.ask.time,
          reward_cents: majorToCents(scenario.ask.reward),
          currency: scenario.ask.currency,
          dry_run: false,
        },
        Date.now(),
      );
      await runPipeline(db, quest.id, env, secret, { scenario });
      const done = getQuest(db, quest.id);
      if (!done) {
        process.stdout.write("The first run was cleared by a reset.\n");
        return;
      }
      if (done.invite_token) {
        const link = `${env.publicBaseUrl}/invite/${done.invite_token}`;
        const { default: QRCode } = await import("qrcode");
        process.stdout.write(`${link}\n`);
        process.stdout.write(`${await QRCode.toString(link, { type: "terminal", small: true })}\n`);
        process.stdout.write(`PIN ${done.pin}\n`);
      } else {
        process.stdout.write(`No invite yet. Status ${done.status}. See ${env.demoLogPath}\n`);
      }
      return;
    }
    resumeIncomplete(db, env, secret, { scenario });
    const server = createApp(db, env, scenario);
    startHumanSweeper(db, env);
    server.listen(env.port, "0.0.0.0", () => {
      process.stdout.write(`OneAway listening on port ${env.port}\nMode: ${env.demoMode}\nYou're closer than you think.\n`);
    });
    return;
  }

  if (command !== "run" && !dryRun) {
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
    return;
  }

  const text = flag(rest, "--text") ?? (dryRun ? "Need a camera operator for a 2 hour shoot" : "");
  const place = flag(rest, "--place") ?? (dryRun ? "King West, Toronto" : "");
  const time = flag(rest, "--time") ?? (dryRun ? "Saturday 2pm" : "");
  const rewardFlag = flag(rest, "--reward") ?? (dryRun ? "20" : "");
  if (!text || !place || !time || !rewardFlag) {
    process.stderr.write(`${usage()}\n`);
    process.exitCode = 1;
    return;
  }
  const quest = createQuest(
    db,
    {
      text,
      place,
      time,
      reward_cents: majorToCents(Number(rewardFlag)),
      currency: (flag(rest, "--currency") ?? "CAD").toUpperCase(),
      dry_run: dryRun,
    },
    Date.now(),
  );
  await runPipeline(db, quest.id, env, secret);
  for (const event of listEvents(db, quest.id)) {
    process.stdout.write(`${JSON.stringify(event)}\n`);
  }
  process.stdout.write(`${JSON.stringify(questResource(db, mustGetQuest(db, quest.id), env.publicBaseUrl))}\n`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
