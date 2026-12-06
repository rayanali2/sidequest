# OneAway — team coordination (mirrors Linear SID-5)

Linear thread: https://linear.app/sidequesthackai/issue/SID-5 — reply there or open a PR here.
Product spec: SideQuest Master PRD v4 (Rayan and Jimmy each have a copy). Deadline Sun Dec 6, 5 PM ET.

## Product
OneAway (formerly SideQuest). Tagline: "You're closer than you think."
A requester types one real-world ask (intro, prototype test, coffee chat, access) with an optional reward.
An agent picks a Scout from the requester's own contacts, finds the right Helper in that Scout's network,
sends the Helper a zero-install link, the Helper accepts, they check in with a QR code or PIN, and the reward split appears.

## Decisions so far (Rayan)
- The loop runs from one action: one button, and the agent runs the whole loop with no approval click at each step.
- Scouts (middlemen like Adarsh) are onboarded OneAway users with their own imported contacts. Discovery is two hops over that graph: the agent picks the Scout from the requester's onboarded contacts, then finds the Helper in the Scout's contacts and contacts them automatically through whatever channel the Scout has (email first, then phone, then LinkedIn), with a zero-install accept link. Voice (ElevenLabs) is a later add-on.
- Second hop (Scout -> Helper): a Grok bot through Rayan's logged-in Grok account. Octoparse is parked.
- Demo scenario: Rayan asks for an intro -> the agent picks his friend Adarsh (a software engineer at Magic Hour) as Scout -> Runbo Li, a CEO Adarsh knows, is the Helper. Rayan knows both personally.
  AI models (OpenRouter + Grok) play the Scout and Helper replies so the run always completes; a real phone can open the Helper link and take over.
- Every live step has a hard timeout and a recorded fallback, so the stage demo cannot stall.
- UI: minimal React + Tailwind + shadcn, built around the 21st.dev components Endless (3D corridor during the run) and Team showcase (reveal of the ranked people).
- Rewards: $20 example split 80/20 Helper/Scout, shown as simulated money. Free quests supported.
- Record every event with timestamps (time to Scout, time to accept, time to complete) for the pitch and a small live pilot.

## Proposed owners (Jimmy, change anything)
- Jimmy's agents: shared contract, core data model and state, Scout/Helper link flows, ranking, check-in and completion, reward ledger.
- Rayan's side: requester UI and visual design, end-to-end testing on 3 devices, demo, submission and build-in-public.
- Rayan's side has already built the pieces below so the demo works now; take them over or replace them as you prefer.

## Repo layout
- `agent/` — TypeScript loop service: `POST /quests/run`, `GET /quests/:id/events` (Server-Sent Events), SQLite state, OpenRouter + Grok adapters, `GET /metrics`. Lands next.
- `web/` — Next.js + shadcn UI for the one-button run, the Helper accept page and the receipt. Lands next.
- `submission/` — tracks and rules, Devpost draft, pitch, video script, build-in-public posts, stage runbook.

## Open questions for Jimmy
1. Requester platform: responsive web (current build) or native iOS?
2. Stack: keep the current TypeScript/Next.js/SQLite setup, or move it onto your stack (DB, auth, realtime)?
3. Which credits and keys do you have (LLM, database, payments)?
4. Will you own the shared contract and schema? Where should it live in this repo?

## Working agreement
- Branch off `main` and open PRs; do not push to `main` directly.
- Never commit secrets; keys live in local `.env` files only.
