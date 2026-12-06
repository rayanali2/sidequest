import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { agentRoot } from "../src/paths.js";
import { loadScenario } from "../src/scenario.js";

test("the shipped scenario is valid and editable", () => {
  const scenario = loadScenario(path.join(agentRoot, "demo", "scenario.json"));
  assert.equal(scenario.requester.name, "Rayan");
  assert.equal(scenario.scout_x_handle, "rythmpanchal");
  assert.equal(scenario.contacts.some((person) => person.name === "Rythm Panchal"), true);
  assert.equal(scenario.helper.name, "Runbo Li");
  assert.equal(scenario.ask.text.includes("CEO"), true);
  assert.equal(scenario.ask.reward, 20);
});

test("a scenario with a bad handle fails at load", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sq-scenario-"));
  const file = path.join(dir, "scenario.json");
  writeFileSync(
    file,
    JSON.stringify({
      requester: { name: "Avery" },
      ask: { text: "help", place: "Toronto", time: "Saturday", reward: 20 },
      scout_x_handle: "not a handle",
      contacts: [{ name: "Maya Chen" }],
    }),
  );
  assert.throws(() => loadScenario(file), /scout_x_handle/);
});
