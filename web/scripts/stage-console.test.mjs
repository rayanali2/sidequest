// The iOS stage's real-phone side (scripts/stage-console.mjs): `npm test`, no browser, no tunnel, no network.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { helperPath, publicOrigin, startConsole, tunnelAddress } from "../../scripts/stage-console.mjs";

const fakeTunnel = (lines, { fail = false } = {}) => () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.pid = 0;
  setImmediate(() => {
    if (fail) return child.emit("error", new Error("ENOENT"));
    for (const line of lines) child.stderr.emit("data", line);
  });
  return child;
};

test("the tunnel address is read from cloudflared's output", () => {
  assert.equal(tunnelAddress("INF |  https://calm-river-12.trycloudflare.com  |\n"), "https://calm-river-12.trycloudflare.com");
  assert.equal(tunnelAddress("INF Requesting new quick Tunnel"), null);
});

test("an address you give wins, and a bad one is refused", async () => {
  const given = await publicOrigin(3000, { env: { STAGE_PUBLIC_ORIGIN: "https://x.trycloudflare.com/" } });
  assert.deepEqual([given.origin, given.kind], ["https://x.trycloudflare.com", "given"]);
  await assert.rejects(publicOrigin(3000, { env: { STAGE_PUBLIC_ORIGIN: "x.trycloudflare.com" } }), /must be an origin/);
});

test("with cloudflared the phone gets the tunnel; without it, the Wi-Fi address", async () => {
  const tunnel = await publicOrigin(3000, { env: {}, spawnTunnel: fakeTunnel(["noise\n", "https://calm-river-12.trycloudflare.com\n"]) });
  assert.deepEqual([tunnel.origin, tunnel.kind], ["https://calm-river-12.trycloudflare.com", "tunnel"]);
  const missing = await publicOrigin(3000, { env: {}, spawnTunnel: fakeTunnel([], { fail: true }) });
  assert.equal(missing.kind, "wifi");
  assert.match(missing.origin, /^http:\/\/[\d.]+:3000$/);
  const off = await publicOrigin(3000, { env: { STAGE_TUNNEL: "off" }, spawnTunnel: () => assert.fail("must not start a tunnel") });
  assert.equal(off.kind, "wifi");
});

test("the Helper's link is the latest /h/ link sent to the Helper, and nobody else's", () => {
  const messages = [
    { to: "scout@example.com", text: "Open http://127.0.0.1:1/s/abc" },
    { to: "+14165550101", text: "Hi. http://127.0.0.1:1/h/old_1" },
    { to: "+14165550101", text: "Hi. http://127.0.0.1:1/h/new-2 thanks" },
    { to: "other@example.com", text: "http://127.0.0.1:1/h/not-theirs" },
  ];
  assert.equal(helperPath(messages, ["+14165550101", "helper@example.com"]), "/h/new-2");
  assert.equal(helperPath(messages.slice(0, 1), ["+14165550101"]), null);
});

test("the console waits, then shows the link on the public address as a QR", async () => {
  const messages = [];
  const shown = await startConsole({ outbox: async () => messages, name: "Runbo", to: ["+14165550101"], origin: "https://calm.trycloudflare.com" });
  try {
    const state = async () => (await fetch(new URL("state", shown.url))).json();
    assert.equal((await state()).link, null);
    const heard = new Promise((resolve) => shown.onLink(resolve));
    messages.push({ to: "+14165550101", text: "Hi. http://127.0.0.1:1/h/tok_9" });
    const now = await state();
    assert.equal(now.link, "https://calm.trycloudflare.com/h/tok_9");
    assert.match(now.svg, /^<svg/);
    assert.equal(await heard, now.link);
    assert.match(await (await fetch(shown.url)).text(), /<h1>Runbo<\/h1>/);
  } finally {
    shown.close();
  }
});

test("the judge demo's console finds the Scout's link, not the Helper's", async () => {
  const { linkPath } = await import("../../scripts/stage-console.mjs");
  const messages = [
    { to: "adarsh@example.com", text: "Rayan needs a favor: http://127.0.0.1:3000/s/scout_1" },
    { to: "+14165550101", text: "Can you help? http://127.0.0.1:3000/h/helper_1" },
  ];
  assert.equal(linkPath(messages, ["adarsh@example.com"], "s"), "/s/scout_1");
  assert.equal(linkPath(messages, ["adarsh@example.com"], "h"), null);
  assert.equal(linkPath(messages, ["+14165550101"]), "/h/helper_1");
});
