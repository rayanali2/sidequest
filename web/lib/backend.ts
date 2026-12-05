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
