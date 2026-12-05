// What the room hears and sees: the five cues and each person's note, the mute, the flood on a yes, and the one-line finding.
//   npm run e2e:sound        boots its own agent stacks (simulated, then human) and a silent headless Chrome
//
// A cue is every oscillator the page starts in one synchronous call, read from the page's own Web Audio calls, so
// nothing in the app exists only for the test. Chrome runs with --mute-audio (see launch() in e2e-lib.mjs): nothing is heard.
import { noteFor, scale } from "../lib/chord.ts";
import { bootAgentStack, laptop, launch, phone, startAgentQuest } from "./e2e-lib.mjs";

const results = [];
async function test(name, body) {
  try {
    await body();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}  ${error.message.split("\n")[0]}`);
  }
}
const expect = (ok, message) => { if (!ok) throw new Error(message); };

const spy = () => {
  window.__cues = [];
  window.__contexts = 0;
  window.__voice = 0;
  let group = null;
  const close = () => {
    const { freqs, panners } = group;
    group = null;
    if (!freqs.length) return;
    // The fixed cues are told apart by their notes and size; a cue sung by named people has panners on its notes.
    const cue = freqs[0] === 2100 ? "tick"
      : freqs.includes(150) ? "lock"
      : freqs.length === 2 && freqs[1] === 587 ? "resolve"
      : freqs.length === 3 ? "split" : "yes";
    window.__cues.push({ cue, t: performance.now(), freqs, pans: panners.map((node) => node.pan.value), sung: panners.length > 0 });
  };
  const create = BaseAudioContext.prototype.createOscillator;
  BaseAudioContext.prototype.createOscillator = function () {
    if (!group) { group = { freqs: [], panners: [] }; queueMicrotask(close); }
    return create.call(this);
  };
  const pan = BaseAudioContext.prototype.createStereoPanner;
  BaseAudioContext.prototype.createStereoPanner = function () {
    const node = pan.call(this);
    group?.panners.push(node);
    return node;
  };
  const set = AudioParam.prototype.setValueAtTime;
  AudioParam.prototype.setValueAtTime = function (value, at) {
    // Only oscillator pitches are above 100; gain envelopes sit below 1.
    if (group && value > 100) group.freqs.push(value);
    return set.call(this, value, at);
  };
  const Context = window.AudioContext;
  window.AudioContext = class extends Context { constructor(...args) { super(...args); window.__contexts++; } };
  const fetchIt = window.fetch;
  window.fetch = (input, ...rest) => { if (String(input?.url ?? input).includes("/api/voice")) window.__voice++; return fetchIt(input, ...rest); };
};

const browser = await launch();

async function watchedRun(stack, preset) {
  const context = await browser.newContext(laptop);
  await context.addInitScript(spy);
  if (preset) await context.addInitScript((value) => { try { localStorage.setItem("oneaway.sound", value); } catch {} }, preset);
  const page = await context.newPage();
  const warnings = [];
  page.on("console", (message) => { if (["warning", "error"].includes(message.type())) warnings.push(message.text()); });
  await page.goto(stack.webOrigin + "/", { waitUntil: "domcontentloaded" });
  await page.locator("#ask").waitFor();
  const before = await page.evaluate(() => ({ contexts: window.__contexts, cues: window.__cues.length }));
  await page.locator("#ask").fill("Need a camera operator for Saturday");
  await page.getByRole("button", { name: "Start" }).click();
  await page.getByRole("link", { name: /Receipt/ }).waitFor({ timeout: 170000 });
  const after = await page.evaluate(() => ({
    cues: window.__cues,
    voice: window.__voice,
    found: document.querySelectorAll(".verdict-found").length,
    names: Object.fromEntries(["you", "scout", "helper"].map((who) => [who, document.querySelector(`[data-actor="${who}"] .actor-name`)?.textContent ?? ""])),
  }));
  await context.close();
  return { before, after, warnings };
}

const simulated = await bootAgentStack({ mode: "simulated" });
console.log(`simulated stack: ${simulated.webOrigin}\n`);
try {
  await test("a full run plays ticks, two locks, one yes, one split, and stays silent before the first tap", async () => {
    const { before, after, warnings } = await watchedRun(simulated);
    const count = (name) => after.cues.filter((entry) => entry.cue === name).length;
    expect(before.contexts === 0 && before.cues === 0, `audio before any tap: ${JSON.stringify(before)}`);
    expect(count("tick") > 0, "no ticks");
    expect(count("lock") === 2, `locks: ${count("lock")}`);
    expect(count("yes") === 1, `yes: ${count("yes")}`);
    expect(count("split") === 1, `split: ${count("split")}`);
    expect(count("resolve") >= 1, "no resolve");
    const ticks = after.cues.filter((entry) => entry.cue === "tick").map((entry) => entry.t);
    const busiest = Math.max(...ticks.map((t) => ticks.filter((other) => other >= t && other < t + 1000).length));
    expect(busiest <= 6, `${busiest} ticks in one second`);
    expect(after.voice === 0, "the agent spoke with tones on");
    expect(after.found === 0, "a recorded lookup showed a finding");
    expect(!warnings.some((text) => /audio|autoplay/i.test(text)), "audio warning in the console: " + warnings.join(" | "));
    console.log(`      ${["tick", "resolve", "lock", "yes", "split"].map((name) => `${name} ${count(name)}`).join(", ")}; most ticks in a second: ${busiest}`);
  });

  await test("every route has its own chord: each person's note, only scale notes, panned to their side", async () => {
    const { after } = await watchedRun(simulated);
    const { you, scout, helper } = after.names;
    expect(you && scout && helper, `names on the screen: ${JSON.stringify(after.names)}`);
    const of = (name) => after.cues.filter((entry) => entry.cue === name);
    const [scoutLock, helperLock] = of("lock");
    const [yes] = of("yes");
    const [split] = of("split");
    for (const entry of [...of("lock"), yes, split]) expect(entry.sung, `${entry.cue} was the fixed cue: ${JSON.stringify(entry.freqs)}`);
    // The low knock stays; the note above it is the person's own.
    expect(scoutLock.freqs[0] === 150 && scoutLock.freqs[1] === noteFor(scout), `Scout lock ${JSON.stringify(scoutLock.freqs)}, wanted ${noteFor(scout)}`);
    expect(helperLock.freqs[0] === 150 && helperLock.freqs[1] === noteFor(helper), `Helper lock ${JSON.stringify(helperLock.freqs)}, wanted ${noteFor(helper)}`);
    // The yes: requester, Scout, Helper in route order, then the same three together.
    const sung = [yes.freqs[0], yes.freqs[2], yes.freqs[4]];
    expect(sung.join() === [noteFor(you), noteFor(scout), noteFor(helper)].join(), `yes order ${sung.join()}`);
    expect([yes.freqs[6], yes.freqs[8], yes.freqs[10]].join() === sung.join(), `yes chord ${yes.freqs.join()}`);
    // The split: the Scout's note, then the Helper's an octave up.
    expect(split.freqs[0] === noteFor(scout) && split.freqs[1] === noteFor(helper) * 2, `split ${split.freqs.join()}`);
    // Nothing off the scale: every pitch is a scale note or the octave above one.
    const allowed = new Set([...scale, ...scale.map((hz) => hz * 2), 150]);
    for (const entry of [...of("lock"), yes, split]) for (const hz of entry.freqs) expect(allowed.has(hz), `${entry.cue} played ${hz} Hz`);
    // Panned, within range, and not all to one place.
    const pans = [...scoutLock.pans, ...helperLock.pans, ...yes.pans, ...split.pans];
    expect(pans.length > 0 && pans.every((value) => Math.abs(value) <= 0.8 + 1e-6), `pans ${pans.join()}`);
    expect(new Set(yes.pans.map((value) => value.toFixed(2))).size > 1, `yes pans all the same: ${yes.pans.join()}`);
    console.log(`      ${you} ${noteFor(you)} Hz, ${scout} ${noteFor(scout)} Hz, ${helper} ${noteFor(helper)} Hz; yes pans ${[...new Set(yes.pans.map((value) => value.toFixed(2)))].join(" / ")}`);
  });

  await test("muted plays nothing", async () => {
    const { after } = await watchedRun(simulated, "off");
    expect(after.cues.length === 0, `muted run played ${after.cues.length} cues`);
    expect(after.voice === 0, "muted run asked for a voice");
  });
} finally {
  simulated.close();
}

const human = await bootAgentStack({ mode: "human" });
console.log(`\nhuman stack: ${human.webOrigin}\n`);
try {
  await test("tapping yes at 390 by 844 floods the screen, taps the phone, and the PIN box is in view", async () => {
    const requesterContext = await browser.newContext(laptop);
    const helperContext = await browser.newContext(phone);
    await helperContext.addInitScript(() => {
      window.__buzz = [];
      Object.defineProperty(navigator, "vibrate", { configurable: true, value: (pattern) => { window.__buzz.push(pattern); return true; } });
      window.__flood = { seen: 0, gone: 0, color: "" };
      new MutationObserver(() => {
        const node = document.querySelector(".yes-flood");
        if (node && !window.__flood.seen) { window.__flood.seen = performance.now(); window.__flood.color = getComputedStyle(node).backgroundColor; }
        if (!node && window.__flood.seen && !window.__flood.gone) window.__flood.gone = performance.now();
      }).observe(document, { childList: true, subtree: true });
    });
    const requester = await requesterContext.newPage();
    const helper = await helperContext.newPage();
    const href = await startAgentQuest(requester, human.webOrigin);
    await helper.goto(href, { waitUntil: "domcontentloaded" });
    const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
    await yes.waitFor();
    await yes.evaluate((el) => { el.click(); el.click(); });
    await helper.locator("#pin").waitFor({ timeout: 30000 });
    await helper.waitForFunction(() => window.__flood.gone > 0, null, { timeout: 5000 });
    const seen = await helper.evaluate(() => ({ flood: window.__flood, buzz: window.__buzz, rect: document.querySelector("#pin").getBoundingClientRect().toJSON(), view: innerHeight, scrolled: scrollY }));
    expect(seen.flood.seen > 0, "no flood");
    expect(seen.flood.gone - seen.flood.seen < 1000, `flood lasted ${Math.round(seen.flood.gone - seen.flood.seen)} ms`);
    expect(/213, 250, 158/.test(seen.flood.color), `flood colour ${seen.flood.color}`);
    expect(seen.buzz.length === 1 && seen.buzz[0] === 30, `vibrate ${JSON.stringify(seen.buzz)}`);
    expect(seen.rect.top >= 0 && seen.rect.bottom <= seen.view, `PIN box not in view: ${Math.round(seen.rect.top)}-${Math.round(seen.rect.bottom)} of ${seen.view}`);
    await requesterContext.close();
    await helperContext.close();
  });

  const watchFlood = () => {
    window.__stage = { floods: 0, on: false, seen: 0, gone: 0, yesAt: 0 };
    new MutationObserver(() => {
      const node = document.querySelector(".yes-flood");
      if (node && !window.__stage.on) { window.__stage.on = true; if (!window.__stage.floods++) window.__stage.seen = performance.now(); }
      if (!node && window.__stage.on) { window.__stage.on = false; if (!window.__stage.gone) window.__stage.gone = performance.now(); }
      if (!window.__stage.yesAt && /said yes/.test(document.querySelector(".stage-headline")?.textContent ?? "")) window.__stage.yesAt = performance.now();
    }).observe(document, { childList: true, subtree: true, characterData: true });
  };
  const floods = (page) => page.evaluate(() => window.__stage);

  await test("the stage floods once, within 300 ms of a live yes and clear by 900 ms; a reload and a late stage do not flood again", async () => {
    const requesterContext = await browser.newContext(laptop);
    const helperContext = await browser.newContext(phone);
    const stageContext = await browser.newContext(laptop);
    await stageContext.addInitScript(watchFlood);
    const requester = await requesterContext.newPage();
    const helper = await helperContext.newPage();
    const stage = await stageContext.newPage();
    const href = await startAgentQuest(requester, human.webOrigin);
    const stageHref = new URL(await requester.getByRole("link", { name: /^Stage/ }).getAttribute("href"), human.webOrigin).toString();
    await stage.goto(stageHref, { waitUntil: "domcontentloaded" });
    await stage.getByRole("heading", { name: /Waiting for/ }).waitFor({ timeout: 30000 });
    expect((await floods(stage)).floods === 0, "the stage flooded before any yes");
    await helper.goto(href, { waitUntil: "domcontentloaded" });
    const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
    await yes.waitFor();
    await yes.tap();
    await stage.waitForFunction(() => window.__stage.gone > 0, null, { timeout: 15000 });
    const live = await floods(stage);
    expect(live.floods === 1, `floods on a live yes: ${live.floods}`);
    expect(live.gone - live.seen < 900, `flood lasted ${Math.round(live.gone - live.seen)} ms`);
    expect(Math.abs(live.seen - live.yesAt) < 300, `flood ${Math.round(live.seen - live.yesAt)} ms from the headline`);
    // The stage replays the whole history when it reconnects: a reload reads the same burst.
    await stage.reload({ waitUntil: "domcontentloaded" });
    await stage.getByRole("heading", { name: /said yes/ }).waitFor({ timeout: 15000 });
    await stage.waitForTimeout(2500);
    expect((await floods(stage)).floods === 0, "a replayed yes flooded again");
    // And a stage opened after the yes never floods.
    const late = await stageContext.newPage();
    await late.goto(stageHref, { waitUntil: "domcontentloaded" });
    await late.getByRole("heading", { name: /said yes/ }).waitFor({ timeout: 15000 });
    await late.waitForTimeout(2500);
    expect((await floods(late)).floods === 0, "a stage opened after the yes flooded");
    await requesterContext.close();
    await helperContext.close();
    await stageContext.close();
  });

  await test("with reduced motion the flood is a still colour, not an animation", async () => {
    const requesterContext = await browser.newContext(laptop);
    const helperContext = await browser.newContext({ ...phone, reducedMotion: "reduce" });
    await helperContext.addInitScript(() => {
      window.__still = null;
      new MutationObserver(() => {
        const node = document.querySelector(".yes-flood");
        if (node && !window.__still) window.__still = { name: getComputedStyle(node).animationName, opacity: getComputedStyle(node).opacity };
      }).observe(document, { childList: true, subtree: true });
    });
    const requester = await requesterContext.newPage();
    const helper = await helperContext.newPage();
    const href = await startAgentQuest(requester, human.webOrigin);
    await helper.goto(href, { waitUntil: "domcontentloaded" });
    const yes = helper.getByRole("button", { name: /Yes, I.ll help/ });
    await yes.waitFor();
    await yes.tap();
    await helper.waitForFunction(() => window.__still, null, { timeout: 10000 });
    const style = await helper.evaluate(() => window.__still);
    expect(style.name === "none" && style.opacity === "1", `animated under reduced motion: ${JSON.stringify(style)}`);
    await requesterContext.close();
    await helperContext.close();
  });
} finally {
  human.close();
  await browser.close();
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
