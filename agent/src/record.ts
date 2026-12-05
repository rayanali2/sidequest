import { writeFileSync } from "node:fs";
import { majorToCents } from "./money.js";
import type { Env } from "./env.js";
import { defaultGrok } from "./grok-cli.js";
import { discoverWithGrokCli } from "./grok-stages.js";
import { draftWithLlm, openRouterLlm, scoreWithLlm, structureWithLlm } from "./llm.js";
import type { Scenario } from "./scenario.js";

/** Runs the live stages with the long recording timeout and writes the fixture. */
export async function recordDemo(env: Env, scenario: Scenario): Promise<void> {
  const llm = openRouterLlm(env);
  const grok = defaultGrok(env);
  const timeout = env.recordTimeoutMs;
  const fields = {
    text: scenario.ask.text,
    place: scenario.ask.place,
    time: scenario.ask.time,
    reward_cents: majorToCents(scenario.ask.reward),
    currency: scenario.ask.currency,
  };
  const ask = [fields.text, fields.place, fields.time].join(" ");
  let structured = {
    summary: scenario.ask.text,
    skills_needed: [] as string[],
    constraints: [] as string[],
  };
  let scoutScores: { name: string; score: number; reason: string }[] = [];
  let helperScores: { name: string; score: number; reason: string }[] = [];
  let draft = scenario.script;
  if (env.openRouterApiKey) {
    process.stderr.write("record stage=structure\n");
    structured = await structureWithLlm(llm, fields, timeout);
    process.stderr.write("record stage=scouts\n");
    scoutScores = await scoreWithLlm(
      llm,
      ask,
      scenario.contacts.map((person) => ({ name: person.name, role: person.role, company: person.company, notes: person.notes })),
      timeout,
    );
    process.stderr.write("record stage=helpers\n");
    helperScores = await scoreWithLlm(
      llm,
      ask,
      [scenario.helper, ...scenario.network].map((person) => ({ name: person.name, role: person.role, company: person.company, notes: person.notes })),
      timeout,
    );
    process.stderr.write("record stage=draft\n");
    const scout = scenario.contacts.find((person) => person.x_handle === scenario.scout_x_handle) ?? scenario.contacts[0];
    draft = await draftWithLlm(
      llm,
      { requester: scenario.requester.name, scout: scout.name, helper: scenario.helper.name, ask, reward: `${scenario.ask.reward} ${scenario.ask.currency}`, script: scenario.script },
      timeout,
    );
  } else {
    process.stderr.write("record openrouter skipped: OPENROUTER_API_KEY is not set\n");
  }
  const scout = scenario.contacts.find((person) => person.x_handle === scenario.scout_x_handle) ?? scenario.contacts[0];
  process.stderr.write("record stage=discover\n");
  let people: Awaited<ReturnType<typeof discoverWithGrokCli>> = [];
  try {
    people = await discoverWithGrokCli(
      grok,
      { ask, place: fields.place, time: fields.time, scoutName: scout.name, scoutHandle: scenario.scout_x_handle },
      timeout,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`record discover stopped: ${message}\n`);
  }
  const bundle = {
    recorded_at: new Date().toISOString(),
    source: env.openRouterApiKey ? "openrouter+grok-cli" : "scenario-script+grok-cli",
    description: "Recorded by npm run record-demo. The example helper lives in demo/scenario.json.",
    llm: {
      structured,
      scout_scores: scoutScores,
      helper_scores: helperScores,
      draft,
    },
    grok: {
      citations: people.map((person) => person.source_url).filter((url) => url.length > 0),
      candidates: people.map((person) => ({
        name: person.name,
        role: person.role,
        company: person.company,
        notes: person.notes,
        profile_url: person.profile_url,
        source_url: person.source_url,
        x_handle: person.x_handle,
      })),
    },
    octoparse: { task_id: "", status: "skipped", rows: [] },
  };
  writeFileSync(env.fixturePath, `${JSON.stringify(bundle, null, 2)}\n`);
}
