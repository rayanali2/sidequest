# OneAway demo path

You're closer than you think.

## Cast

`demo/scenario.json` is the preset.

Emma asks for an intro to a CEO.
The agent picks Emma's friend Liam Patel as the Scout.
The Helper is Sofia Reyes, CEO of Northwind Labs, named in that file and in Liam's seeded contacts.
Emma knows both, and Liam works at Northwind Labs. Liam's role is blank and editable in `demo/scenario.json`.

## What is live

`npm run demo` validates the scenario and listens on `0.0.0.0`.
It then runs the scenario with no approval step.
The OpenRouter stages have a 6 second budget (`STAGE_TIMEOUT_MS`). The Grok stage has 30 seconds (`GROK_TIMEOUT_MS`) and runs beside the visible run, so a slow search never delays it:

- Structure the ask with OpenRouter (`OPENROUTER_STRUCTURE_MODEL`, default `anthropic/claude-haiku-5.5`).
- Rank the scenario contacts with OpenRouter (`OPENROUTER_RANK_MODEL`, default `anthropic/claude-sonnet-5.5`). The Scout is the contact whose `x_handle` is `scout_x_handle`.
- Hop one ranks the requester's onboarded contacts and picks the Scout.
- Hop two ranks that Scout's own contacts and picks the Helper.
- Grok enriches the Helper's public profile, web search on.
- Draft Liam's vouch and Sofia's accept line with the draft model (`OPENROUTER_DRAFT_MODEL`, default the structure model).

The helper link uses the LAN address, and the terminal prints that URL as a QR code.
Then the process waits `SIM_DELAY_MS` (default 3 seconds; the stage runbook uses 30). The wait ends the moment a phone accepts.
If the quest is still `NOMINATED`, the model accepts as Sofia and, after another wait, checks in with the PIN.
A phone that accepts during the first wait keeps the quest and is the Helper: the model does not check in for it, and the run waits for the phone to check in with the PIN. A phone that has opened the link gets `SIM_OPEN_GRACE_MS` more. With no phone, the model accepts and checks in so the requester always reaches the receipt.
`DEMO_MODE=human` turns the stand-ins off: nothing accepts or checks in until a real phone does, and a wait nobody answers within `HUMAN_TIMEOUT_MS` expires the quest. See `README.md`.
`npm start` serves the same API and does not auto-run the scenario.
`POST /quests/run` on either server still plays the scenario cast.

## What is recorded

`fixtures/discovery.json` is the recorded bundle for structure, scout scores, Grok discovery, and the drafted lines.
A live model or Grok call that times out or throws uses that file, or the `script` lines in the scenario, and continues.
The quest event does not say that a fallback happened.
stderr and `data/demo.log` get a line like `fallback stage=discover reason=...`.
A stage that works live logs `live stage=draft ms=2404` instead, so a clean run has no `fallback` line.
The Grok result can land after the invite: it is added to the quest as a `discover` event when it arrives.

The Helper in this demo is the scenario's Helper (Sofia Reyes), not a person invented from an empty search.
Grok's own candidate list is still stored on the discover event.

Octoparse is not on this path.
The adapter remains in `src/adapters/octoparse.ts` and runs only when `OCTOPARSE_ENABLED=1`.

`--dry-run` is a separate rehearsal.
Every event on that run has `"replay": true`.
The silent fallback above is not a dry run, and a dry run does not auto-accept.

## Refresh the recording

Edit `demo/scenario.json` first.
Export `OPENROUTER_API_KEY` in the environment. Do not put the key in a committed file.
Then, from `agent/`:

```bash
npm run record-demo
```

That command calls OpenRouter and the Grok CLI with `RECORD_TIMEOUT_MS` (default 120000) and overwrites `fixtures/discovery.json`.
It does not use the 6 second demo budget.
If Grok returns nobody, the file keeps an empty candidate list and the demo still uses the scenario Helper.
The fixture shipped here is that case: the `liampatel` search named nobody, and OpenRouter was not set, so `llm` holds the scenario script.
A successful run replaces the file in one write at the end.

## Metrics

Every event row in SQLite has `created_at`.
`GET /metrics` reports, per quest, milliseconds from creation to the Scout event, to accept, and to complete.
