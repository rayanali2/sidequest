import assert from "node:assert/strict";
import test from "node:test";
import { loadEnv } from "../src/env.js";
import { openRouterLlm } from "../src/llm.js";

const KEY = "sk-test-secret-key";
const env = loadEnv({ openRouterApiKey: KEY, openRouterBaseUrl: "http://openrouter.test/api/v1" });

function reply(status: number, body: unknown): { fetchImpl: typeof fetch; requests: { body: Record<string, unknown> }[] } {
  const requests: { body: Record<string, unknown> }[] = [];
  const fetchImpl = (async (_url: unknown, init?: RequestInit) => {
    requests.push({ body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetchImpl, requests };
}

test("draft uses the draft model with a token cap, and returns the reply text", async () => {
  const { fetchImpl, requests } = reply(200, { choices: [{ finish_reason: "stop", message: { content: '{"vouch":"a","accept":"b"}' } }] });
  const text = await openRouterLlm(env, fetchImpl).complete({ purpose: "draft", prompt: "p", timeoutMs: 1000 });
  assert.equal(text, '{"vouch":"a","accept":"b"}');
  assert.equal(requests[0].body.model, env.draftModel);
  assert.notEqual(env.draftModel, env.rankModel);
  assert.equal(requests[0].body.max_tokens, 4000);
});

test("rank keeps the rank model and sets no token cap", async () => {
  const { fetchImpl, requests } = reply(200, { choices: [{ message: { content: "{}" } }] });
  await openRouterLlm(env, fetchImpl).complete({ purpose: "rank", prompt: "p", timeoutMs: 1000 });
  assert.equal(requests[0].body.model, env.rankModel);
  assert.equal("max_tokens" in requests[0].body, false);
});

test("a reply split into typed parts is joined", async () => {
  const { fetchImpl } = reply(200, { choices: [{ message: { content: [{ type: "text", text: '{"a":' }, { type: "text", text: "1}" }] } }] });
  const text = await openRouterLlm(env, fetchImpl).complete({ purpose: "draft", prompt: "p", timeoutMs: 1000 });
  assert.equal(text, '{"a":1}');
});

test("an HTTP error carries the provider message and never the key", async () => {
  const { fetchImpl } = reply(400, { error: { message: "Reasoning is mandatory for this endpoint", code: 400 } });
  await assert.rejects(
    openRouterLlm(env, fetchImpl).complete({ purpose: "draft", prompt: "p", timeoutMs: 1000 }),
    (err: Error) => {
      assert.match(err.message, /HTTP 400: Reasoning is mandatory/);
      assert.equal(err.message.includes(KEY), false);
      return true;
    },
  );
});

test("an empty reply names the model and finish reason", async () => {
  const { fetchImpl } = reply(200, { choices: [{ finish_reason: "length", message: { content: "", reasoning: "thinking" } }] });
  await assert.rejects(
    openRouterLlm(env, fetchImpl).complete({ purpose: "draft", prompt: "p", timeoutMs: 1000 }),
    (err: Error) => {
      assert.match(err.message, /empty or truncated result/);
      assert.match(err.message, /finish_reason=length/);
      assert.match(err.message, new RegExp(env.draftModel));
      assert.equal(err.message.includes(KEY), false);
      return true;
    },
  );
});

test("a reply cut off by the token limit fails even when some text came back", async () => {
  const { fetchImpl } = reply(200, { choices: [{ finish_reason: "length", message: { content: "{\"summary\":\"Rayan got" } }] });
  await assert.rejects(openRouterLlm(env, fetchImpl).complete({ purpose: "summary", prompt: "p", timeoutMs: 1000 }), /finish_reason=length/);
});

test("a 200 that carries an error object is an error, not an empty result", async () => {
  const { fetchImpl } = reply(200, { error: { message: "upstream provider down", code: 502 } });
  await assert.rejects(
    openRouterLlm(env, fetchImpl).complete({ purpose: "draft", prompt: "p", timeoutMs: 1000 }),
    /upstream provider down/,
  );
});
