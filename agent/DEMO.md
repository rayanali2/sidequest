# OneAway demo path

You're closer than you think.

## Cast

`demo/scenario.json` is the preset.

Rayan asks for an intro to a VC.
The agent picks Rayan's friend Nitya as the Scout.
The Helper is Alicia Romero, the example VC named on Nitya in that file.
Edit the names there. They are examples.

## What is live

`npm run demo` validates the scenario and listens on `0.0.0.0`.
It then runs the scenario with no approval step.
These stages have an 8 second budget (`STAGE_TIMEOUT_MS`):

- Structure the ask with OpenRouter (`OPENROUTER_STRUCTURE_MODEL`, default `anthropic/claude-haiku-5.5`).
- Rank the scenario contacts with OpenRouter (`OPENROUTER_RANK_MODEL`, default `anthropic/claude-sonnet-5.5`). The Scout is the contact whose `x_handle` is `scout_x_handle`.
- Hop one ranks the requester's onboarded contacts and picks the Scout.
- Hop two ranks that Scout's own contacts and picks the Helper.
- Grok enriches the Helper's public profile, web search on.
- Draft Nitya's vouch and the VC's accept line with the rank model.

The helper link uses the LAN address, and the terminal prints that URL as a QR code.
Then the process waits `SIM_DELAY_MS` (default 3 seconds).
If the quest is still `NOMINATED`, the model accepts as the VC and, after another wait, checks in with the PIN.
A phone that accepts during the first wait keeps the quest. The model still checks in with the PIN after the second wait, unless the phone has done it first, so the requester always reaches the receipt.
`npm start` serves the same API and does not auto-run the scenario.
`POST /quests/run` on either server still plays the scenario cast.

## What is recorded

`fixtures/discovery.json` is the recorded bundle for structure, scout scores, Grok discovery, and the drafted lines.
A live model or Grok call that times out or throws uses that file, or the `script` lines in the scenario, and continues.
The quest event does not say that a fallback happened.
stderr and `data/demo.log` get a line like `fallback stage=discover reason=...`.

The Helper in this demo is the scenario's example VC, not a person invented from an empty search.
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
It does not use the 8 second demo budget.
If Grok returns nobody, the file keeps an empty candidate list and the demo still uses the scenario Helper.
The fixture shipped here is that case: the `nitya` search named nobody, and OpenRouter was not set, so `llm` holds the scenario script.
A successful run replaces the file in one write at the end.

## Metrics

Every event row in SQLite has `created_at`.
`GET /metrics` reports, per quest, milliseconds from creation to the Scout event, to accept, and to complete.
