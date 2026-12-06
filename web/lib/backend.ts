/**
 * Which backend the web server talks to.
 *
 *   ONEAWAY_BACKEND=agent   (default) the TypeScript loop service in agent/, through ONEAWAY_AGENT_URL.
 *   ONEAWAY_BACKEND=django  the Django API in backend/, through lib/django/.
 *
 * Only the server routes under app/api/ read this. The browser always talks to its own origin and
 * receives the same event frames either way, so no component changes with the switch.
 */
export type BackendMode = "agent" | "django";

export function backendMode(): BackendMode {
  return process.env.ONEAWAY_BACKEND?.trim().toLowerCase() === "django" ? "django" : "agent";
}

/**
 * TEST_MODE_LABELS (the same switch the Django backend reads). Off (`off`, `false`, `0`, `no`) only for the stage
 * demo, where everyone on screen is us: the "Stripe test mode" / "test money" lines are hidden. On by default,
 * so anyone a real message reaches is told the money isn't real.
 */
export function testLabels(): boolean {
  return !["off", "false", "0", "no"].includes(process.env.TEST_MODE_LABELS?.trim().toLowerCase() ?? "");
}
