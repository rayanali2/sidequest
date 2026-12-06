// Boots the whole "real run" stack on this machine for the rehearsal in e2e-real-run.mjs: Django (a scratch SQLite
// database, the seeded test people), a local stand-in for Resend and Twilio (scripts/fake-delivery.py), a local stand-in
// for Stripe (scripts/fake-stripe.py) and the production web build in front of Django.
// Every outside-service key is set empty or to a fake first, so nothing here can message a person or touch a card.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, lanAddress, waitFor, webRoot } from "../web/scripts/e2e-lib.mjs";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Every variable in the repo's .env.example (and this shell) that looks like a credential, set empty. */
function blanked() {
  const names = new Set(Object.keys(process.env));
  try {
    for (const line of readFileSync(path.join(repoRoot, ".env.example"), "utf8").split("\n")) {
      const name = line.match(/^#?\s*([A-Z][A-Z0-9_]*)=/)?.[1];
      if (name) names.add(name);
    }
  } catch { /* the shell's own variables still get blanked */ }
  const secretish = /(KEY|SECRET|TOKEN|PASSWORD|AUTH|SID|SUPABASE|TWILIO|RESEND|STRIPE|DJANGO_|DATABASE_URL|ONEAWAY|PUBLIC_BASE_URL|FROM)/;
  return Object.fromEntries([...names].filter((name) => secretish.test(name)).map((name) => [name, ""]));
}

function start(command, args, options, name, logs) {
  const child = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const keep = (chunk) => { logs.push(`[${name}] ${chunk}`); if (logs.length > 600) logs.shift(); };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  return child;
}

function run(command, args, options) {
  const done = spawnSync(command, args, { encoding: "utf8", ...options });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${(done.stdout + done.stderr).slice(-2000)}`);
}

/**
 * @param {{ log?: (line: string) => void }} options
 * Resolves with the seeded cast, the web origin (on the LAN address, as a phone would open it), the sink's origin and a close().
 */
/** Some keys from the repo's .env (git-ignored), read without printing them. Missing file or key: "". */
export function dotenvValues(names) {
  const values = Object.fromEntries(names.map((name) => [name, ""]));
  try {
    for (const line of readFileSync(path.join(repoRoot, ".env"), "utf8").split("\n")) {
      const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
      if (match && names.includes(match[1])) values[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
    }
  } catch { /* no .env: every AI step uses its rule */ }
  return values;
}

/**
 * The seeded cast, read from the database after `seed_demo` (never typed here, so a cast change in the seed needs no edit):
 * the Scout is who has allowed the Requester to route through them, the Helper is the CEO in the Scout's contacts.
 * { requester, scout, helper }, each { username, name, first, email, phone } (the Helper's username is "").
 */
export function readCast(backendDir, env) {
  const script = [
    "import json",
    "from accounts.models import RoutingConsent",
    "from contacts.models import Contact",
    "c = RoutingConsent.objects.filter(routing_allowed=True, scout__is_test=True, requester__is_test=True).select_related('scout', 'requester').order_by('id').first()",
    "h = Contact.objects.filter(owner=c.scout, title__icontains='ceo').order_by('id').first()",
    "u = lambda x: {'username': x.username, 'name': x.display_name, 'email': x.email, 'phone': ''}",
    "print('CAST=' + json.dumps({'requester': u(c.requester), 'scout': u(c.scout), 'helper': {'username': '', 'name': h.display_name, 'email': h.email, 'phone': h.phone}}))",
  ].join("\n");
  const done = spawnSync("uv", ["run", "python", "manage.py", "shell", "-c", script], { cwd: backendDir, env, encoding: "utf8" });
  const line = (done.stdout || "").split("\n").find((l) => l.startsWith("CAST="));
  if (done.status !== 0 || !line) throw new Error(`could not read the seeded cast:\n${(done.stdout + done.stderr).slice(-1500)}`);
  const cast = JSON.parse(line.slice(5));
  for (const who of Object.values(cast)) who.first = who.name.split(/\s+/)[0];
  return cast;
}

/**
 * Options, all off by default (what the rehearsal and `make real-stack` use):
 *   host     the origin's host, LAN address by default; the stage demo uses 127.0.0.1 so venue Wi-Fi can't matter.
 *   labels   false = TEST_MODE_LABELS=off on Django and the web: no "Stripe test mode" / "test money" wording.
 *   liveAI   true = the model and web search keys from the repo .env, so the ranking agent really runs (rules if the
 *            network drops). Nothing else in .env is used: texts, emails and Stripe stay local.
 *   backendEnv  extra settings for Django (the stage gives the check-in code longer than 60 s).
 *   texts    false = no texts at all, so every message goes by email (the stage's real-email mode).
 *   forwardEmail  { "demo@example.com": "real@inbox" } (or a function of the cast that returns it): those people's emails are also sent for real, through Resend
 *            with RESEND_API_KEY / RESEND_FROM from the repo .env (the sink sends them; Django keeps no real keys).
 */
export async function bootRealStack({ log = console.log, host = lanAddress(), labels = true, liveAI = false, backendEnv: extra = {},
  texts = true, forwardEmail = {} } = {}) {
  const logs = [];
  const scratch = mkdtempSync(path.join(os.tmpdir(), "oneaway-real-"));
  const [sinkPort, stripePort, backendPort, webPort] = [await freePort(), await freePort(), await freePort(), await freePort()];
  const children = [];
  let cast = null;
  const close = () => {
    for (const child of children) { try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ } }
    try { rmSync(scratch, { recursive: true, force: true }); } catch { /* best effort */ }
  };
  try {
    if (!existsSync(path.join(webRoot, ".next", "BUILD_ID"))) {
      log("no web build yet: running `next build` (about a minute)");
      run("npx", ["next", "build"], { cwd: webRoot, env: { ...process.env, ...blanked(), NEXT_PUBLIC_BACKEND_URL: "" } });
    }
    const webOrigin = `http://${host}:${webPort}`;
    const sink = `http://127.0.0.1:${sinkPort}`;
    const backendEnv = {
      ...process.env,
      ...blanked(),
      DJANGO_DEBUG: "true",
      DEV_AUTH_ENABLED: "true",
      DJANGO_ALLOWED_HOSTS: "localhost,127.0.0.1,0.0.0.0",
      DATABASE_URL: `sqlite:///${path.join(scratch, "db.sqlite3")}`,
      LINK_SIGNING_SECRET: "local-rehearsal-only",
      PUBLIC_BASE_URL: webOrigin,
      // No model and no search: every AI step uses its rule or template, built from the quest's own facts, so the
      // ranking is the same on every machine. (The recorded answers in questmaster/fixtures/ describe one fixed ask,
      // "…at Stan HQ today", and would put that place and time into every message.)
      QUESTMASTER_FIXTURES: "false",
      // Resend and Twilio, but pointed at the local sink by the shim: the text goes where a phone would get it.
      FAKE_DELIVERY_BASE: sink,
      PYTHONPATH: path.join(repoRoot, "scripts", "fake-delivery-shim"),
      RESEND_API_KEY: "re_fake",
      RESEND_FROM: "OneAway <oneaway@example.com>",
      ...(texts ? { TWILIO_ACCOUNT_SID: "ACfake", TWILIO_AUTH_TOKEN: "fake", TWILIO_FROM: "+15005550006", TWILIO_VERIFIED_NUMBERS: "*" } : {}),
      // Stripe test mode against the local stand-in: the reward is held on a test card, claimed and transferred.
      STRIPE_API_BASE: `http://127.0.0.1:${stripePort}`,
      STRIPE_SECRET_KEY: "sk_test_fake",
      STRIPE_PUBLISHABLE_KEY: "pk_test_fake",
      STRIPE_CONNECT_RETURN_URL: `${webOrigin}/stripe/return`,
      ...(labels ? {} : { TEST_MODE_LABELS: "off" }),
      ...(liveAI ? dotenvValues(["OPENROUTER_API_KEY", "EXA_API_KEY", "BRAVE_SEARCH_API_KEY"]) : {}),
      ...extra,
    };
    const backendDir = path.join(repoRoot, "backend");
    log("backend: migrate and seed the test people");
    run("uv", ["run", "python", "manage.py", "migrate", "--noinput"], { cwd: backendDir, env: backendEnv });
    run("uv", ["run", "python", "manage.py", "seed_demo"], { cwd: backendDir, env: backendEnv });
    cast = readCast(backendDir, backendEnv);

    const forwarding = Object.entries(typeof forwardEmail === "function" ? forwardEmail(cast) : forwardEmail);
    const resend = forwarding.length ? dotenvValues(["RESEND_API_KEY", "RESEND_FROM"]) : {};
    const sinkEnv = forwarding.length
      ? { ...process.env, FORWARD_EMAIL_MAP: forwarding.map(([demo, real]) => `${demo}=${real}`).join(","),
          FORWARD_RESEND_API_KEY: resend.RESEND_API_KEY, FORWARD_RESEND_FROM: resend.RESEND_FROM }
      : process.env;
    children.push(start("python3", [path.join(repoRoot, "scripts", "fake-delivery.py"), String(sinkPort)], { cwd: repoRoot, env: sinkEnv }, "sink", logs));
    children.push(start("python3", [path.join(repoRoot, "scripts", "fake-stripe.py"), String(stripePort)], { cwd: repoRoot }, "stripe", logs));
    children.push(start("uv", ["run", "uvicorn", "config.asgi:application", "--port", String(backendPort)], { cwd: backendDir, env: backendEnv }, "backend", logs));
    // The worker that retries a failed capture or transfer and fires step deadlines (real people's deadlines are long here).
    children.push(start("uv", ["run", "python", "manage.py", "run_timeouts"], { cwd: backendDir, env: backendEnv }, "timeouts", logs));
    children.push(start("npx", ["next", "start", "--hostname", "0.0.0.0", "--port", String(webPort)], {
      cwd: webRoot,
      env: {
        ...process.env,
        ...blanked(),
        ONEAWAY_BACKEND: "django",
        ONEAWAY_DJANGO_DEV_USER: "demo_rayan",
        ONEAWAY_DJANGO_URL: `http://127.0.0.1:${backendPort}`,
        ...(labels ? {} : { TEST_MODE_LABELS: "off" }),
      },
    }, "web", logs));

    await waitFor(`${sink}/health`, 30000, (s) => s === 200);
    await waitFor(`http://127.0.0.1:${backendPort}/api/health`, 90000, (s) => s === 200);
    await waitFor(`http://127.0.0.1:${webPort}/`, 90000, (s) => s === 200);
  } catch (error) {
    close();
    throw new Error(`${error.message}\n${logs.join("").slice(-3000)}`);
  }
  return { cast, webOrigin: `http://${host}:${webPort}`, backend: `http://127.0.0.1:${backendPort}`, sink: `http://127.0.0.1:${sinkPort}`, logs, close };
}

/** Every message the sink was handed, oldest first: { id, channel, to, subject, text }. */
export async function outbox(sink) {
  return (await (await fetch(sink + "/outbox")).json()).messages;
}

/** Wait for a message to `to` (an E.164 number or an email) whose text carries a link of the given kind (s, h or c). Resolves with its path. */
export async function waitForLink(sink, { to, kind, ms = 30000 }) {
  const end = Date.now() + ms;
  const pattern = new RegExp(`https?://[^\\s]+/${kind}/([A-Za-z0-9_-]+)`);
  for (;;) {
    const hit = (await outbox(sink)).find((m) => m.to === to && pattern.test(m.text));
    if (hit) return { message: hit, path: new URL(hit.text.match(pattern)[0]).pathname };
    if (Date.now() > end) throw new Error(`no message to ${to.replace(/.(?=.{4})/g, "*")} with a /${kind}/ link in ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
