import type { DatabaseSync } from "node:sqlite";
import { contactHelper, notifyScout } from "./adapters/channel.js";
import { deliverInvite } from "./adapters/delivery.js";
import {
  grokFromFixture,
  loadFixture,
  octoparseFromFixture,
  scoresFromFixture,
  structuredFromFixture,
} from "./adapters/fixture.js";
import { discoverWithOctoparse } from "./adapters/octoparse.js";
import { loadContacts } from "./contacts.js";
import { llmReachable, unreachableLlm } from "./probe.js";
import { appendEvent, listResumable, mustGetQuest, patchQuest, transition } from "./db.js";
import type { Env } from "./env.js";
import { delay, playCast } from "./cast.js";
import { defaultGrok, type GrokRunner } from "./grok-cli.js";
import { discoverWithGrokCli, enrichWithGrok } from "./grok-stages.js";
import { findUserByName, listOnboardedScouts, listOwnedContacts } from "./graph.js";
import { newPin, signInvite } from "./invite.js";
import { draftWithLlm, openRouterLlm, scoreWithLlm, structureWithLlm, type LlmRunner } from "./llm.js";
import { logServer } from "./log.js";
import { formatMoney, splitCents } from "./money.js";
import { personView, rankPeople, type ModelScore } from "./rank.js";
import type { Scenario, ScenarioScript } from "./scenario.js";
import { postReward } from "./stages/checkin.js";
import { createPayment, settleTransfers } from "./stripe.js";
import type { AdapterReport, FixtureFile, Person, QuestRow, RankedPerson, StructuredAsk } from "./types.js";

/**
 * The person as the screen sees them. A photo named in the scenario follows the person by name,
 * so it shows even when the run reads its contacts from the graph instead of the scenario file.
 */
function shown(scenario: Scenario | null | undefined, ranked: RankedPerson): Record<string, unknown> {
  const view = personView(ranked);
  if (view.photo || !scenario) return view;
  const key = ranked.person.name.trim().toLowerCase();
  const known = [...scenario.contacts, scenario.helper].find((person) => person.name.trim().toLowerCase() === key);
  return known?.photo ? { ...view, photo: known.photo } : view;
}

export interface RunOptions {
  scenario?: Scenario | null;
  grok?: GrokRunner;
  llm?: LlmRunner;
  sleep?: (ms: number) => Promise<void>;
  /** When false, leave the quest at NOMINATED for a person to accept. */
  play?: boolean;
  waitForCast?: boolean;
}

const running = new Set<string>();

function askBlob(quest: QuestRow, structured: StructuredAsk | null): string {
  const skills = structured?.skills_needed.join(" ") ?? "";
  return [quest.text, quest.place, quest.time_window, structured?.summary ?? "", skills].join(" ");
}

function dedupe(people: Person[]): Person[] {
  const seen = new Set<string>();
  const out: Person[] = [];
  for (const person of people) {
    const key = `${person.source}|${person.name}|${person.profile_url}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(person);
  }
  return out;
}

function parsePerson(json: string | null): Person | null {
  if (!json) return null;
  return JSON.parse(json) as Person;
}

function readRecorded(env: Env): FixtureFile | null {
  try {
    return loadFixture(env.fixturePath);
  } catch {
    return null;
  }
}

async function liveOrRecorded<T>(env: Env, questId: string, stage: string, live: () => Promise<T>, recorded: () => T): Promise<T> {
  const started = Date.now();
  try {
    const value = await live();
    logServer(env, questId, `live stage=${stage} ms=${Date.now() - started}`);
    return value;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logServer(env, questId, `fallback stage=${stage} reason=${message} ms=${Date.now() - started}`);
    return recorded();
  }
}

export async function runPipeline(
  db: DatabaseSync,
  questId: string,
  env: Env,
  secret: string,
  options: RunOptions = {},
): Promise<void> {
  if (running.has(questId)) return;
  running.add(questId);
  try {
    await Promise.resolve();
    await advance(db, questId, env, secret, options);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      const quest = mustGetQuest(db, questId);
      appendEvent(db, quest, "error", message, { error: message }, Date.now());
      patchQuest(db, questId, { step: "error" }, Date.now());
    } catch {
      /* the quest was cleared by a reset while it ran */
    }
  } finally {
    running.delete(questId);
  }
}

async function advance(db: DatabaseSync, questId: string, env: Env, secret: string, options: RunOptions): Promise<void> {
  let quest = mustGetQuest(db, questId);
  if (quest.status === "CHECKED_IN") {
    postReward(db, questId, Date.now());
    await settleTransfers(db, env, questId);
    return;
  }
  if (quest.status !== "CREATED" && quest.status !== "SCOUTING") return;
  if (quest.step === "stalled" || quest.step === "error" || quest.step === "nominated") return;

  // Quest creation: put the reward on a Stripe test PaymentIntent. Falls back to the simulated ledger on any problem.
  await createPayment(db, env, questId);
  const now = () => Date.now();
  const fixture = quest.dry_run ? loadFixture(env.fixturePath) : null;
  const grok = options.grok ?? defaultGrok(env);
  const llm = options.llm ?? ((await llmReachable(env)) ? openRouterLlm(env) : unreachableLlm);
  const fields = {
    text: quest.text,
    place: quest.place,
    time: quest.time_window,
    reward_cents: quest.reward_cents,
    currency: quest.currency,
  };

  if (quest.status === "CREATED") {
    let structured: StructuredAsk;
    let evidence: unknown;
    if (fixture) {
      structured = structuredFromFixture(fixture, fields);
      evidence = { fixture: env.fixturePath, structured };
    } else {
      structured = await liveOrRecorded(
        env,
        questId,
        "structure",
        () => structureWithLlm(llm, fields, env.stageTimeoutMs),
        () => {
          const recorded = readRecorded(env);
          return recorded
            ? structuredFromFixture(recorded, fields)
            : {
                summary: quest.text,
                skills_needed: [],
                constraints: [],
                place: quest.place,
                time: quest.time_window,
                reward_cents: quest.reward_cents,
                currency: quest.currency,
              };
        },
      );
      evidence = { structured };
    }
    const summary = fixture
      ? `Structured the ask from the recorded response: ${structured.summary}`
      : `Structured the ask: ${structured.summary}`;
    patchQuest(db, questId, { structured_json: JSON.stringify(structured), step: "structured" }, now());
    quest = mustGetQuest(db, questId);
    appendEvent(db, quest, "structure", summary, evidence, now());
    quest = transition(db, questId, "SCOUTING", now());
  }

  const structured = quest.structured_json ? (JSON.parse(quest.structured_json) as StructuredAsk) : null;
  const blob = askBlob(quest, structured);

  const requester = options.scenario ? findUserByName(db, options.scenario.requester.name) : null;
  const graphScouts = requester && !fixture ? listOnboardedScouts(db, requester.id) : [];
  const useGraph = graphScouts.length > 0;
  let contacts: Person[] = [];
  try {
    contacts = useGraph ? graphScouts : options.scenario ? options.scenario.contacts : loadContacts(env.contactsPath);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    appendEvent(db, quest, "scouts", `Could not read contacts: ${message}`, { path: env.contactsPath, error: message }, now());
    patchQuest(db, questId, { step: "stalled" }, now());
    return;
  }

  const scoutModel = fixture
    ? scoresFromFixture(fixture.llm?.scout_scores)
    : await liveOrRecorded(
        env,
        questId,
        "scouts",
        () =>
          scoreWithLlm(
            llm,
            blob,
            contacts.map((person) => ({ name: person.name, role: person.role, company: person.company, notes: person.notes })),
            env.stageTimeoutMs,
          ),
        () => scoresFromFixture(readRecorded(env)?.llm?.scout_scores),
      );
  const rankedScouts = rankPeople(blob, contacts, scoutModel);
  if (rankedScouts.length === 0) {
    appendEvent(
      db,
      quest,
      "scouts",
      "No first-degree contacts in the file, so nobody can be a Scout.",
      { path: env.contactsPath, count: 0 },
      now(),
    );
    patchQuest(db, questId, { step: "stalled" }, now());
    return;
  }
  const designated = options.scenario
    ? rankedScouts.find((row) => row.person.x_handle === options.scenario?.scout_x_handle)
    : undefined;
  const scout = designated?.person ?? rankedScouts[0].person;
  patchQuest(db, questId, { scout_json: JSON.stringify(scout), step: "scouted" }, now());
  quest = mustGetQuest(db, questId);
  appendEvent(
    db,
    quest,
    "scouts",
    `Ranked ${rankedScouts.length} contact${rankedScouts.length === 1 ? "" : "s"}. Scout is ${scout.name}.`,
    {
      hop: 1,
      contacts_file: useGraph ? "users.contacts" : options.scenario ? env.scenarioPath : env.contactsPath,
      chosen: shown(options.scenario, rankedScouts.find((row) => row.person.name === scout.name) ?? rankedScouts[0]),
      ranked: rankedScouts.map((row) => shown(options.scenario, row)),
      llm: true,
    },
    now(),
  );

  const exampleHelper = useGraph ? null : (options.scenario?.helper ?? null);
  const grokReport = (foundPeople: Person[]): AdapterReport => ({
    adapter: "grok",
    available: true,
    summary:
      foundPeople.length === 0
        ? "Grok search returned no named candidates."
        : `Grok search returned ${foundPeople.length} candidate${foundPeople.length === 1 ? "" : "s"}.`,
    evidence: {
      candidates: foundPeople.map((person) => ({
        name: person.name,
        role: person.role,
        company: person.company,
        profile_url: person.profile_url,
        source_url: person.source_url,
        notes: person.notes,
        x_handle: person.x_handle,
      })),
    },
    candidates: foundPeople,
  });
  const publishDiscovery = (target: QuestRow, found: AdapterReport[]): Person[] => {
    const people: Person[] = [];
    for (const report of found) {
      people.push(...report.candidates);
      appendEvent(
        db,
        target,
        "discover",
        report.summary,
        { adapter: report.adapter, available: report.available, evidence: report.evidence },
        now(),
      );
    }
    return dedupe(people);
  };

  // The Grok CLI starts a session and searches the web, which takes far longer than the other stages.
  // It starts the moment the Scout is known and has its own budget, so the reveal below does not wait for it.
  const discovering: Promise<Person[]> | null =
    !fixture && !(useGraph && scout.user_id)
      ? liveOrRecorded(
          env,
          questId,
          "discover",
          () =>
            discoverWithGrokCli(
              grok,
              {
                ask: blob,
                place: quest.place,
                time: quest.time_window,
                scoutName: scout.name,
                scoutHandle: scout.x_handle || options.scenario?.scout_x_handle || "",
              },
              env.grokTimeoutMs,
            ),
          () => grokFromFixture(readRecorded(env) ?? { grok: { candidates: [] } }).candidates,
        )
      : null;
  discovering?.catch(() => undefined);

  // Hold so the requester can read who was picked before the next hop starts.
  if (!fixture && options.scenario) await (options.sleep ?? delay)(env.revealMs);

  const reports: AdapterReport[] = [];
  let candidates: Person[] = [];
  let discoveryDeferred = false;
  if (useGraph && scout.user_id) {
    candidates = listOwnedContacts(db, scout.user_id);
  } else if (fixture) {
    reports.push(grokFromFixture(fixture), octoparseFromFixture(fixture));
  } else if (discovering && exampleHelper) {
    // The scenario names the Helper, so nothing downstream needs Grok's list. It lands on the discover event when it is done.
    discoveryDeferred = true;
    void (async () => {
      const found = [grokReport(await discovering)];
      if (env.octoparseEnabled) found.push(await discoverWithOctoparse(env));
      const people = publishDiscovery(mustGetQuest(db, questId), found);
      patchQuest(db, questId, { candidates_json: JSON.stringify(people) }, now());
    })().catch((err: unknown) => logServer(env, questId, `discover result dropped: ${err instanceof Error ? err.message : String(err)}`));
  } else if (discovering) {
    reports.push(grokReport(await discovering));
    if (env.octoparseEnabled) reports.push(await discoverWithOctoparse(env));
  }
  if (!useGraph && !discoveryDeferred) candidates = publishDiscovery(quest, reports);
  patchQuest(db, questId, { candidates_json: JSON.stringify(candidates), step: "discovered" }, now());
  quest = mustGetQuest(db, questId);
  if (candidates.length === 0 && !exampleHelper) {
    appendEvent(
      db,
      quest,
      "helpers",
      "No second-degree candidates came back. Nobody was invented to fill the gap.",
      { adapters: reports.map((report) => ({ adapter: report.adapter, available: report.available })) },
      now(),
    );
    patchQuest(db, questId, { step: "stalled" }, now());
    return;
  }

  let rankedHelpers;
  let helper;
  if (exampleHelper) {
    helper = exampleHelper;
    rankedHelpers = [{ person: helper, score: 100, reason: "Example CEO named in the scenario." }];
  } else {
    const helperModel = fixture
      ? scoresFromFixture(fixture.llm?.helper_scores)
      : await liveOrRecorded(
          env,
          questId,
          "helpers",
          () =>
            scoreWithLlm(
              llm,
              blob,
              candidates.map((person) => ({ name: person.name, role: person.role, company: person.company, notes: person.notes })),
              env.stageTimeoutMs,
            ),
          () => scoresFromFixture(readRecorded(env)?.llm?.helper_scores),
        );
    rankedHelpers = rankPeople(blob, candidates, helperModel);
    helper = rankedHelpers[0].person;
  }
  // The profile lookup is slow and nothing waits for it. It starts as soon as the Helper is known and runs beside the rest.
  const lookingUp = useGraph
    ? liveOrRecorded(
        env,
        questId,
        "discover",
        () =>
          enrichWithGrok(
            grok,
            { name: helper.name, role: helper.role, company: helper.company, linkedin_url: helper.linkedin_url },
            env.grokTimeoutMs,
          ),
        () => ({ summary: "", source_url: "" }),
      )
    : null;
  lookingUp?.catch(() => undefined);
  const split = splitCents(quest.reward_cents);
  const exp = now() + env.inviteTtlSeconds * 1000;
  const token = signInvite(secret, quest.id, exp);
  const pin = newPin();
  const link = `${env.publicBaseUrl}/invite/${token}`;
  patchQuest(
    db,
    questId,
    {
      helper_json: JSON.stringify(helper),
      invite_token: token,
      invite_expires_at: exp,
      pin,
    },
    now(),
  );
  quest = transition(db, questId, "NOMINATED", now());
  patchQuest(db, questId, { step: "nominated" }, now());
  quest = mustGetQuest(db, questId);
  const script: ScenarioScript = options.scenario?.script ?? {
    vouch: `${scout.name} can introduce ${helper.name}.`,
    accept: `${helper.name} accepted.`,
  };
  const drafting: Promise<ScenarioScript> =
    fixture || !options.scenario
      ? Promise.resolve(script)
      : liveOrRecorded(
          env,
          questId,
          "draft",
          () =>
            draftWithLlm(
              llm,
              {
                requester: options.scenario?.requester.name ?? "",
                scout: scout.name,
                helper: helper.name,
                ask: blob,
                script,
              },
              env.stageTimeoutMs,
            ),
          () => script,
        );
  // Written while the requester reads who was found, so the invite can carry it.
  drafting.catch(() => undefined);
  const helperSummary = useGraph
    ? `Ranked ${rankedHelpers.length} contact${rankedHelpers.length === 1 ? "" : "s"} in ${scout.name}'s network. Helper is ${helper.name}. ${rankedHelpers[0].reason}`
    : exampleHelper
      ? `Helper is ${helper.name}, the CEO in ${scout.name}'s network.`
      : `Ranked ${rankedHelpers.length} helper candidate${rankedHelpers.length === 1 ? "" : "s"}. Top is ${helper.name}.`;
  appendEvent(
    db,
    quest,
    "helpers",
    helperSummary,
    { hop: 2, chosen: shown(options.scenario, rankedHelpers[0]), ranked: rankedHelpers.map((row) => shown(options.scenario, row)) },
    now(),
  );
  const [lines] = await Promise.all([drafting, !fixture && options.scenario ? (options.sleep ?? delay)(env.revealMs) : Promise.resolve()]);
  appendEvent(
    db,
    quest,
    "invite",
    `Invite is ready for ${helper.name}. ${formatMoney(split.helper_cents, quest.currency)} helper, ${formatMoney(split.scout_cents, quest.currency)} scout, simulated. PIN ${pin}.`,
    {
      link,
      pin,
      vouch: lines.vouch,
      via: helper.email ? "email" : helper.phone ? "sms" : helper.linkedin_url ? "linkedin" : "link",
      requester: requester?.name ?? "",
      expires_at: new Date(exp).toISOString(),
      mode: env.demoMode,
      helper: personView(rankedHelpers[0]),
      scout: { name: scout.name, role: scout.role, company: scout.company, profile_url: scout.profile_url },
      split: { ...split, currency: quest.currency, simulated: true },
    },
    now(),
  );
  // The event lands when the lookup finishes, after the invite it did not hold up.
  if (lookingUp) {
    const lookup = lookingUp.then((enrichment) => {
      appendEvent(
        db,
        mustGetQuest(db, questId),
        "discover",
        enrichment.summary
          ? `Public profile for ${helper.name}: ${enrichment.summary}`
          : `No public profile was added for ${helper.name}.`,
        { hop: 2, helper: helper.name, enrichment },
        now(),
      );
    });
    lookup.catch((err: unknown) => logServer(env, questId, err instanceof Error ? err.message : String(err)));
  }
  // The accept window opens with the invite, not after the vouch is written and sent.
  // Human mode never plays the cast: only a real phone accepts and checks in.
  const shouldPlay = !fixture && options.scenario && options.play !== false && env.demoMode === "simulated";
  const pending = shouldPlay
    ? playCast(db, env, secret, questId, drafting, options.sleep).catch((err: unknown) => {
        logServer(env, questId, err instanceof Error ? err.message : String(err));
      })
    : null;
  const intro = {
    to: helper.email || helper.phone || "",
    subject: `${scout.name} can introduce ${requester?.name ?? "a friend"}`,
    text: `${lines.vouch}\n\nAccept: ${link}`,
  };
  const delivery = quest.dry_run
    ? {
        adapter: "x-dm" as const,
        available: false,
        summary: "Recorded run hands the invite link back. No DM is sent.",
        evidence: { replay: true, link },
        candidates: [],
      }
    : helper.email || helper.phone || helper.linkedin_url
      ? await contactHelper(env, helper, intro)
      : await deliverInvite(env, {
          link,
          helper,
          scoutName: scout.name,
          summary: lines.vouch,
        });
  appendEvent(
    db,
    quest,
    "delivery",
    options.scenario && !fixture ? `${lines.vouch} ${delivery.summary}` : delivery.summary,
    { adapter: delivery.adapter, available: delivery.available, evidence: delivery.evidence, link, vouch: lines.vouch },
    now(),
  );
  if (useGraph) {
    const notice = await notifyScout(
      env,
      scout,
      `${scout.name}, OneAway asked your contact ${helper.name} about this: ${quest.text}`,
    );
    appendEvent(db, quest, "notify", `${scout.name} was told their contact ${helper.name} was asked. ${notice.summary}`, notice.evidence, now());
  }
  if (pending && options.waitForCast) await pending;
}

export function resumeIncomplete(db: DatabaseSync, env: Env, secret: string, options: RunOptions = {}): void {
  for (const quest of listResumable(db)) {
    void runPipeline(db, quest.id, env, secret, options);
  }
}

export function chosenPeople(quest: QuestRow): { scout: Person | null; helper: Person | null } {
  return {
    scout: parsePerson(quest.scout_json),
    helper: parsePerson(quest.helper_json),
  };
}
