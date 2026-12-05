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
import { loadPresets, matchPreset } from "./presets.js";
import { llmReachable, unreachableLlm } from "./probe.js";
import { appendEvent, listResumable, mustGetQuest, patchQuest, transition } from "./db.js";
import type { Env } from "./env.js";
import { delay, playCast } from "./cast.js";
import { defaultGrok, type GrokRunner } from "./grok-cli.js";
import { discoverWithGrokCli, enrichWithGrok } from "./grok-stages.js";
import { findUserByName, IN_ROOM_TAG, listOnboardedScouts, listOwnedContacts } from "./graph.js";
import { newPin, signInvite } from "./invite.js";
import { draftWithLlm, modelFor, openRouterLlm, scoreWithLlm, structureWithLlm, type LlmRunner } from "./llm.js";
import { logServer } from "./log.js";
import { formatMoney, splitCents } from "./money.js";
import { personView, rankPeople, type ModelScore } from "./rank.js";
import type { Scenario, ScenarioScript } from "./scenario.js";
import { postReward } from "./stages/checkin.js";
import { createPayment } from "./stripe.js";
import { finishQuest } from "./outcome.js";
import { observed, timed, type Act, type Observed, type Probe } from "./telemetry.js";
import type { AdapterReport, FixtureFile, Person, QuestRow, RankedPerson, StructuredAsk } from "./types.js";

/**
 * The person as the screen sees them. A photo named in the scenario follows the person by name,
 * so it shows even when the run reads its contacts from the graph instead of the scenario file.
 */
function shown(scenario: Scenario | null | undefined, ranked: RankedPerson): Record<string, unknown> {
  const view = personView(ranked);
  if (view.photo || !scenario) return view;
  const key = ranked.person.name.trim().toLowerCase();
  const known = [...scenario.contacts, scenario.helper, ...scenario.network].find((person) => person.name.trim().toLowerCase() === key);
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
  /** The words as typed or dictated, before filler was dropped. Shown on the first event. */
  heard?: string;
}

const running = new Set<string>();

function askBlob(quest: QuestRow, structured: StructuredAsk | null): string {
  const skills = structured?.skills_needed.join(" ") ?? "";
  return [quest.text, quest.place, quest.time_window, structured?.summary ?? "", skills].join(" ");
}

/** What a Scout can introduce, in the Scout's own notes, so ranking Scouts weighs the people behind them and not only their own job. */
function withNetwork(db: DatabaseSync, scouts: Person[]): Person[] {
  return scouts.map((scout) => {
    if (!scout.user_id) return scout;
    const circle = listOwnedContacts(db, scout.user_id).map((person) => {
      const what = [person.role, person.company].filter(Boolean).join(", ");
      return what ? `${person.name} (${what})` : person.name;
    });
    return circle.length > 0 ? { ...scout, notes: `${scout.notes} Can introduce: ${circle.join("; ")}.`.trim() } : scout;
  });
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

/** What a replayed or recorded step reports: the tool it stands in for, with no time and not live. */
function replayed<T>(probe: Probe, value: T): Observed<T> {
  return { value, act: { id: probe.id, tool: probe.tool, model: probe.model ?? "", ms: 0, live: false } };
}

function modelProbe(env: Env, id: string, purpose: Parameters<typeof modelFor>[1], name = `openrouter.${purpose}`): Probe {
  return { id, kind: "model", tool: "openrouter", name, purpose, model: modelFor(env, purpose) };
}

const grokDiscoverProbe: Probe = { id: "lookup", kind: "tool", tool: "grok", name: "grok.discover", purpose: "discover", model: "grok", log: "discover" };
const grokProfileProbe: Probe = { id: "lookup", kind: "tool", tool: "grok", name: "grok.profile", purpose: "profile", model: "grok", log: "discover" };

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
    await finishQuest(db, env, questId, options.llm);
    return;
  }
  if (quest.status !== "CREATED" && quest.status !== "SCOUTING") return;
  if (quest.step === "stalled" || quest.step === "error" || quest.step === "nominated") return;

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

  const preset = options.scenario ? matchPreset(loadPresets(env.presetsPath), quest.text, options.heard) : null;

  if (quest.status === "CREATED") {
    let structured: StructuredAsk;
    let evidence: Record<string, unknown>;
    const understand: Probe = { ...modelProbe(env, "understand", "structure"), log: "structure" };
    if (fixture) {
      structured = structuredFromFixture(fixture, fields);
      evidence = { fixture: env.fixturePath, structured, acts: [replayed(understand, null).act] };
    } else {
      const understood = await observed(
        db,
        env,
        questId,
        understand,
        () => structureWithLlm(llm, fields, env.stageTimeoutMs),
        () => {
          // Only an ask with a recording gets one. Another ask's recorded summary would say something the person never asked.
          const recorded = preset?.structured ? { llm: { structured: preset.structured } } : null;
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
      structured = understood.value;
      evidence = {
        structured,
        heard: options.heard ?? quest.text,
        ask: { text: quest.text, time: quest.time_window, place: quest.place, reward_cents: quest.reward_cents, currency: quest.currency },
        acts: [understood.act],
      };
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

  const rankProbe: Probe = { ...modelProbe(env, "rank", "rank"), log: "scouts" };
  const helperRankProbe: Probe = { ...rankProbe, log: "helpers" };
  // The words the heuristic matches on: what was asked, not where or when.
  const needBlob = [quest.text, structured?.summary ?? "", structured?.skills_needed.join(" ") ?? ""].join(" ");
  const people = (list: Person[]) => list.map((person) => ({ name: person.name, role: person.role, company: person.company, notes: person.notes }));
  const rankable = useGraph ? withNetwork(db, contacts) : contacts;
  const scoutRankingRun: Promise<Observed<ModelScore[]>> = fixture
    ? Promise.resolve(replayed(rankProbe, scoresFromFixture(fixture.llm?.scout_scores)))
    : observed(
        db,
        env,
        questId,
        rankProbe,
        () => scoreWithLlm(llm, blob, people(rankable), env.stageTimeoutMs),
        () => scoresFromFixture(preset ? preset.scout_scores : useGraph ? [] : readRecorded(env)?.llm?.scout_scores),
      );
  // Every Scout's network is ranked beside the Scout ranking, so the route can follow the ask without another round trip.
  const networks = new Map<string, { pool: Person[]; ranking: Promise<Observed<ModelScore[]>> }>();
  if (useGraph) {
    for (const person of contacts) {
      if (!person.user_id) continue;
      const pool = listOwnedContacts(db, person.user_id);
      networks.set(person.name, {
        pool,
        ranking: observed(
          db,
          env,
          questId,
          helperRankProbe,
          () => scoreWithLlm(llm, blob, people(pool), env.stageTimeoutMs),
          // Another ask's recorded scores would name the wrong people, so an ask with no recording falls back to matching roles.
          () => scoresFromFixture(preset ? preset.helper_scores : []),
        ),
      });
    }
  }
  const scoutRanking = await scoutRankingRun;
  const rankedScouts = rankPeople(needBlob, rankable, scoutRanking.value).map((row) => ({
    ...row,
    person: contacts.find((person) => person.name === row.person.name) ?? row.person,
  }));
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
  // When nobody fits, the run says so and stops: no invite, no stand-in, no payment.
  const noMatch = (closest: RankedPerson | null, via: Person | null, acts: Act[]): void => {
    appendEvent(
      db,
      mustGetQuest(db, questId),
      "nomatch",
      "Nobody one away yet.",
      { closest: closest ? shown(options.scenario, closest) : null, scout: via?.name ?? "", threshold: env.matchThreshold, acts },
      now(),
    );
    patchQuest(db, questId, { step: "nomatch" }, now());
    transition(db, questId, "CANCELLED", now());
  };
  // The route follows the ask: the best-ranked Scout whose network holds a fit. A Scout the model likes but whose
  // people do not fit passes the ask to the next Scout, and when no network fits there is no route at all.
  let route: { scout: Person; ranked: RankedPerson[]; act: Act } | null = null;
  if (useGraph) {
    const tried: { scout: Person; best: RankedPerson | null; act: Act }[] = [];
    for (const row of rankedScouts) {
      const network = networks.get(row.person.name);
      if (!network) continue;
      const ranking = await network.ranking;
      const ranked = rankPeople(needBlob, network.pool, ranking.value);
      tried.push({ scout: row.person, best: ranked[0] ?? null, act: ranking.act });
      if (ranked.length > 0 && ranked[0].score >= env.matchThreshold) {
        route = { scout: row.person, ranked, act: ranking.act };
        break;
      }
    }
    if (!route) {
      const closest = tried.filter((row) => row.best).sort((a, b) => (b.best?.score ?? 0) - (a.best?.score ?? 0))[0];
      noMatch(closest?.best ?? null, closest?.scout ?? null, [scoutRanking.act, ...(closest ? [closest.act] : [])]);
      return;
    }
  }
  // Without the graph the scenario names the Scout, and the model's order is kept for display.
  const designated = !useGraph && options.scenario
    ? rankedScouts.find((row) => row.person.x_handle === options.scenario?.scout_x_handle)
    : undefined;
  const scout = route?.scout ?? designated?.person ?? rankedScouts[0].person;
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
      acts: [scoutRanking.act],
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
  const publishDiscovery = (target: QuestRow, found: AdapterReport[], acts: Act[] = []): Person[] => {
    const people: Person[] = [];
    for (const report of found) {
      people.push(...report.candidates);
      appendEvent(
        db,
        target,
        "discover",
        report.summary,
        { adapter: report.adapter, available: report.available, evidence: report.evidence, ...(report.adapter === "grok" && acts.length > 0 ? { acts } : {}) },
        now(),
      );
    }
    return dedupe(people);
  };

  // The Grok CLI starts a session and searches the web, which takes far longer than the other stages.
  // It starts the moment the Scout is known and has its own budget, so the reveal below does not wait for it.
  const discovering: Promise<Observed<Person[]>> | null =
    !fixture && !(useGraph && scout.user_id)
      ? observed(
          db,
          env,
          questId,
          grokDiscoverProbe,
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

  // The scenario names the Helper, but the model still ranks them against the rest of the Scout's contacts,
  // so the pick is a visible decision. It runs while the reveal below holds.
  const helperPool =
    !fixture && !useGraph && options.scenario && exampleHelper && options.scenario.network.length > 0
      ? [exampleHelper, ...options.scenario.network]
      : null;
  const poolRanking: Promise<Observed<ModelScore[]>> | null = helperPool
    ? observed(
        db,
        env,
        questId,
        helperRankProbe,
        () =>
          scoreWithLlm(
            llm,
            blob,
            helperPool.map((person) => ({ name: person.name, role: person.role, company: person.company, notes: person.notes })),
            env.stageTimeoutMs,
          ),
        () => scoresFromFixture(readRecorded(env)?.llm?.helper_scores),
      )
    : null;
  poolRanking?.catch(() => undefined);

  // Hold so the requester can read who was picked before the next hop starts.
  if (!fixture && options.scenario) await (options.sleep ?? delay)(env.revealMs);

  const reports: AdapterReport[] = [];
  let candidates: Person[] = [];
  let discoveryDeferred = false;
  let discoveredAct: Observed<Person[]> | null = null;
  if (useGraph && scout.user_id) {
    candidates = listOwnedContacts(db, scout.user_id);
  } else if (fixture) {
    reports.push(grokFromFixture(fixture), octoparseFromFixture(fixture));
  } else if (discovering && exampleHelper) {
    // The scenario names the Helper, so nothing downstream needs Grok's list. It lands on the discover event when it is done.
    discoveryDeferred = true;
    void (async () => {
      const discovered = await discovering;
      const found = [grokReport(discovered.value)];
      if (env.octoparseEnabled) found.push(await discoverWithOctoparse(env));
      const people = publishDiscovery(mustGetQuest(db, questId), found, [discovered.act]);
      patchQuest(db, questId, { candidates_json: JSON.stringify(people) }, now());
    })().catch((err: unknown) => logServer(env, questId, `discover result dropped: ${err instanceof Error ? err.message : String(err)}`));
  } else if (discovering) {
    discoveredAct = await discovering;
    reports.push(grokReport(discoveredAct.value));
    if (env.octoparseEnabled) reports.push(await discoverWithOctoparse(env));
  }
  if (!useGraph && !discoveryDeferred) candidates = publishDiscovery(quest, reports, discoveredAct ? [discoveredAct.act] : []);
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

  let rankedHelpers: RankedPerson[];
  let helper: Person;
  let helperActs: Act[] = [];
  if (exampleHelper) {
    helper = exampleHelper;
    if (helperPool && poolRanking) {
      const ranking = await poolRanking;
      helperActs = [ranking.act];
      const ranked = rankPeople(blob, helperPool, ranking.value);
      const chosen = ranked.find((row) => row.person.name === exampleHelper.name) ?? { person: helper, score: 100, reason: "Named in the scenario." };
      rankedHelpers = [chosen, ...ranked.filter((row) => row !== chosen)];
    } else {
      rankedHelpers = [{ person: helper, score: 100, reason: "Example CEO named in the scenario." }];
    }
  } else if (route) {
    rankedHelpers = route.ranked;
    helper = rankedHelpers[0].person;
    helperActs = [route.act];
  } else {
    const helperRanking: Observed<ModelScore[]> = fixture
      ? replayed(rankProbe, scoresFromFixture(fixture.llm?.helper_scores))
      : await observed(
          db,
          env,
          questId,
          helperRankProbe,
          () =>
            scoreWithLlm(
              llm,
              blob,
              candidates.map((person) => ({ name: person.name, role: person.role, company: person.company, notes: person.notes })),
              env.stageTimeoutMs,
            ),
          () => scoresFromFixture(preset?.helper_scores ?? readRecorded(env)?.llm?.helper_scores),
        );
    helperActs = [helperRanking.act];
    rankedHelpers = rankPeople(needBlob, candidates, helperRanking.value);
    helper = rankedHelpers[0].person;
    if (helper && rankedHelpers[0].score < env.matchThreshold) {
      noMatch(rankedHelpers[0], scout, [scoutRanking.act, ...helperActs]);
      return;
    }
  }
  // The profile lookup is slow and nothing waits for it. It starts as soon as the Helper is known and runs beside the rest.
  const lookingUp = useGraph
    ? observed(
        db,
        env,
        questId,
        grokProfileProbe,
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
  // The reward goes on a Stripe test PaymentIntent only now that someone fits, so a run that finds nobody leaves no charge behind.
  // It runs beside the draft below and falls back to the simulated ledger on any problem.
  const paying = timed(db, questId, { kind: "tool", name: "stripe.payment_intent", purpose: "reward" }, () => createPayment(db, env, questId), (id) => id !== null).catch(() => null);
  // The scenario's written lines are about its own Scout and Helper. On any other route they would put words in the wrong mouths.
  const onScenarioRoute =
    !!options.scenario &&
    !!options.scenario.scout_x_handle &&
    scout.x_handle === options.scenario.scout_x_handle &&
    helper.name === options.scenario.helper.name;
  const script: ScenarioScript =
    onScenarioRoute && options.scenario
      ? options.scenario.script
      : {
          vouch: `${scout.name}: I know ${helper.name}. I can make this intro.`,
          accept: `${helper.name}: I'll take the intro.`,
        };
  const draftProbe: Probe = { ...modelProbe(env, "draft", "draft"), log: "draft" };
  const rewardWords = formatMoney(quest.reward_cents, quest.currency);
  const requesterName = options.scenario?.requester.name ?? requester?.name ?? "";
  const drafting: Promise<Observed<ScenarioScript>> =
    fixture || !options.scenario
      ? Promise.resolve(replayed(draftProbe, script))
      : observed(
          db,
          env,
          questId,
          draftProbe,
          () =>
            draftWithLlm(
              llm,
              {
                requester: requesterName,
                scout: scout.name,
                helper: helper.name,
                ask: blob,
                reward: rewardWords,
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
    {
      hop: 2,
      chosen: shown(options.scenario, rankedHelpers[0]),
      ranked: rankedHelpers.map((row) => shown(options.scenario, row)),
      acts: helperActs,
    },
    now(),
  );
  const [drafted] = await Promise.all([drafting, paying, !fixture && options.scenario ? (options.sleep ?? delay)(env.revealMs) : Promise.resolve()]);
  // A person added in the room carries the Scout's own line. It goes out word for word, and no stand-in answers for them.
  const typedVouch = helper.vouch?.trim() ?? "";
  const inRoom = helper.tags?.includes(IN_ROOM_TAG) ?? false;
  const lines: ScenarioScript = {
    ...drafted.value,
    ...(typedVouch ? { vouch: `${scout.name}: ${typedVouch}` } : {}),
    message:
      drafted.value.message ||
      `${helper.name.split(/\s+/)[0]}, ${requesterName || "someone"} asks: “${quest.text.replace(/[.!?\s]+$/, "")}.” ${rewardWords} for your time.`,
  };
  const via = helper.email ? "email" : helper.phone ? "sms" : helper.linkedin_url ? "linkedin" : "link";
  appendEvent(
    db,
    quest,
    "invite",
    `Invite is ready for ${helper.name}. ${formatMoney(split.helper_cents, quest.currency)} helper, ${formatMoney(split.scout_cents, quest.currency)} scout. PIN ${pin}.`,
    {
      link,
      pin,
      vouch: lines.vouch,
      ...(typedVouch ? { vouch_by: "scout" } : {}),
      message: lines.message,
      // The channel is a decision the agent made from what it knows about the Helper, so it is shown as one.
      acts: [drafted.act, { id: "channel", tool: via, model: "", ms: 0, live: true }],
      via,
      requester: requester?.name ?? "",
      // What the Helper's phone shows: where and when, beside the share in split.
      place: quest.place,
      time: quest.time_window,
      expires_at: new Date(exp).toISOString(),
      // A person in the room answers for themselves, so the run waits for their phone whatever the mode.
      mode: inRoom ? "human" : env.demoMode,
      helper: personView(rankedHelpers[0]),
      scout: { name: scout.name, role: scout.role, company: scout.company, profile_url: scout.profile_url },
      split: { ...split, currency: quest.currency, simulated: true },
    },
    now(),
  );
  // The event lands when the lookup finishes, after the invite it did not hold up.
  if (lookingUp) {
    const lookup = lookingUp.then(({ value: enrichment, act }) => {
      appendEvent(
        db,
        mustGetQuest(db, questId),
        "discover",
        enrichment.summary
          ? `Public profile for ${helper.name}: ${enrichment.summary}`
          : `No public profile was added for ${helper.name}.`,
        { hop: 2, helper: helper.name, enrichment, acts: [act] },
        now(),
      );
    });
    lookup.catch((err: unknown) => logServer(env, questId, err instanceof Error ? err.message : String(err)));
  }
  // The accept window opens with the invite, not after the vouch is written and sent.
  // Human mode never plays the cast: only a real phone accepts and checks in.
  const shouldPlay = !fixture && options.scenario && options.play !== false && env.demoMode === "simulated" && !inRoom;
  const pending = shouldPlay
    ? playCast(db, env, secret, questId, drafting.then((result) => result.value), options.sleep).catch((err: unknown) => {
        logServer(env, questId, err instanceof Error ? err.message : String(err));
      })
    : null;
  const intro = {
    to: helper.email || helper.phone || "",
    subject: `${scout.name} can introduce ${requester?.name ?? "a friend"}`,
    text: `${lines.message}\n\n${lines.vouch}\n\nAccept: ${link}`,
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
      ? await timed(db, questId, { kind: "tool", name: `delivery.${via}`, purpose: "invite" }, () => contactHelper(env, helper, intro), (report) => report.available)
      : await timed(
          db,
          questId,
          { kind: "tool", name: "delivery.link", purpose: "invite" },
          () => deliverInvite(env, { link, helper, scoutName: scout.name, summary: lines.vouch }),
          (report) => report.available,
        );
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
