# OneAway — Devpost draft

_Internal note — do not paste this paragraph into Devpost._ Fill every remaining `[[FILL...]]` blank with evidence from the real judged run or final footage before pasting. Do not replace blanks with invented numbers, quotes, or outcomes. The technical and rehearsal facts below are grounded in `submission/test-evidence.md`; re-check them if code changes land before submission.

## Project name

OneAway

## Short description

OneAway turns one typed or spoken real-world ask into a trusted two-hop introduction: someone you know helps route it to the person who can help, they answer on a zero-install link, and the reward split is visible when the favor is completed. You're closer than you think.

## Inspiration

Rayan arrived at HackAI Toronto solo. Jimmy arrived solo too. We met while looking for teammates and started talking about a familiar problem: the hardest part of building is often not writing software — it is reaching the one person who can test it, open a door, or give you five honest minutes.

We came looking for teammates. We realized the people we know can unlock the people and opportunities we need.

Most networking tools stop at a profile, a search result, or an introduction request. We wanted the opposite: a small, concrete, time-boxed ask that moves through a trusted human path and ends with a real-world outcome.

## What it does

OneAway lets a requester type or speak one specific ask and press one action.

Four preset asks sit under the input for the stage (a CEO, a designer, a video maker, and a pastry chef nobody can reach); any other ask works too. The screen becomes a field of faces. As the agent works, candidate faces come into focus, fall away, and form a visible route through the trusted network: requester → Scout → Helper. The same route appears on the requester screen, the room-sized stage view, the receipt, and the phone pages.

The system structures the request, chooses a small set of first-degree Scouts from people the requester knows, and helps a Scout identify someone in the Scout's own network who can actually help. Scouts onboard once and connect contacts with consent. Those contacts stay private to the Scout and are never shown to the requester.

Claude models through OpenRouter structure the ask and rank Scout and Helper candidates. Grok can add public context about a Helper candidate, but it is not the source of the private contact graph. A second screen at `/loop/<questId>` shows the agent's under-the-hood plan → act → observe loop with the real tool, timing, and live/recorded status of each call.

A second screen shows the same route as a room-sized view with a QR code; anyone in the room can scan it and become the Helper. When they say yes their phone floods green, and the PIN on the requester's screen is read out to check in. Sound is on by default as quiet tones, with the agent's voice optional. If the lookup on the Helper finds something live, one line and its source show under the headline. An ask nobody in the cast fits ends on one line, \"Nobody one away yet.\", and no invite is sent.

The Helper opens a zero-install link, sees who referred them, what is being asked, when and where, and what reward share is offered, then accepts or declines. In the Django stack, the Scout also gets a zero-install page for vouching and forwarding, and the in-person check-in can use a QR page or PIN. In the agent stack, the Helper accept and PIN check-in are real phone steps when a phone answers; that stack has no Scout page, so the Scout vouch is an AI stand-in.

The quest then moves through explicit states: created, scouting, vouched, accepted, checked in, completed. Completion is not a match or a click — it is the completed favor. The receipt shows the human path, outcome, and split.

For the demo reward, a $20 CAD amount is represented as $16 to the Helper and $4 to the Scout. With an `sk_test_` key, the agent confirms a Stripe test-mode PaymentIntent for 2000 CAD with a Stripe test payment method. Stripe Connect is enabled on the sandbox, so completion makes two test-mode Transfers: 1600 cents (16.00 CAD) to the Helper test account and 400 cents to the Scout test account. If Stripe errors, the split stays in the ledger. Test card, no real money.

Demo cast disclosure to verify and paste with the final evidence:

In the demo scenario, Rayan asks for an introduction to a CEO. The route is Rayan → Rythm Panchal, a Magic Hour Scout Rayan knows personally → Runbo Li, CEO of Magic Hour and a Helper Rayan also knows personally. Rythm and Runbo are pre-arranged, consenting participants because a live room demo cannot wait for cold outreach. The routing, signed links, state transitions, check-in, and receipt are real product flow. If Rythm's vouch or Runbo's acceptance does not arrive inside the relevant demo window, OneAway may answer with an AI stand-in in simulated/stand-in mode; a person who scans the Helper QR in that window is the Helper instead, and in agent human mode no stand-in accepts or checks in for the Helper. The demo screens carry no AI or test-money marks, so the video and the live pitch say which steps were stand-ins, and this text says the reward is Stripe test mode. The final submission evidence states exactly which steps were human and which were AI stand-ins.

Real-test evidence to insert before submission:

- Judged real end-to-end run: `[[FILL: date/time and duration from created to completed]]`
- Devices used: `[[FILL: exact devices and which browser each used]]`
- Time from invite/QR appearing to Helper accept: `[[FILL: measured time]]`
- Human participant steps: `[[FILL: exact steps performed by Rythm Panchal and Runbo Li]]`
- AI stand-in steps: `[[FILL: exact steps that were AI stand-ins, or “none”]]`
- Real favor completed: `[[FILL: exactly what the Helper did or what introduction/next step happened]]`
- Most useful real feedback or next step received: `[[FILL: one concrete sentence or paraphrase, with permission]]`
- What was live vs test-mode: `[[FILL: precise label — contacts/routing/messages/check-in live; reward in Stripe test mode with test card and no real money; PaymentIntent/ledger/Transfer status exactly as observed]]`
- Final footage proof: `[[FILL: link/timecodes for the run, phone accept, check-in, receipt, and stand-in disclosures]]`

Verified rehearsal evidence we can already state:

- `npm run smoke` boots the agent and production web build, drives three browser contexts with real clicks/taps, and passed 13/13 checks in 27.6 seconds on 2026-12-05 (`912e1a2`), including the no-match ask and a check that no AI, simulated or test-money text is on the receipt, the requester screen or the stage view. It passed 8/8 in 34.7 seconds from a fresh clone including the initial build.
- `npm run smoke:takeover` (a phone that scans the stage QR becomes the Helper and checks in with the PIN; with no phone the stand-in answers) passed 10/10, and `npm run e2e:sound` (the five cues, the green flood on a yes, reduced motion) 4/4.
- Each preset ask reached its route (CEO: Rythm Panchal → Runbo Li; Designer: Jimmy Chung → Sammy; Video: Rythm Panchal → Nitya) and the pastry-chef ask ended on the no-match line, checked with no model keys, so on the recorded scores.
- One simulated run with a Stripe test key completed in 16.6 seconds with a 2000 CAD PaymentIntent and two Transfers of 1600 and 400 cents CAD.
- Four agent human-mode browser-driven runs completed in 28.6–34.7 seconds. They used real clicks/taps in three contexts and no shell/API completion of the Helper flow.
- A Stripe test-mode run confirmed a 2000 CAD PaymentIntent; one live sandbox check completed in 877 ms. A later run on the agent stack made two test Transfers (1600 and 400 cents CAD) to test connected accounts; evidence in `submission/test-evidence.md`.
- The Django browser-driven run passed end to end in 30.5 seconds in scripted click speed terms: Scout link → vouch → copied Helper link → yes → PIN → both confirmations → receipt.
- Mobile reliability tests covered double taps, lost answers, offline PIN entry, reconnects, backgrounded tabs, slow 3G, tap targets, input zoom, sideways scroll, and browsers without the Web Speech API. They pass in Chrome emulation; a real iPhone Safari check remains a pre-show requirement.

## How we built it

OneAway separates probabilistic assistance from deterministic trust and state.

- The requester UI is Next.js/React/TypeScript. Type or speak one ask; browser Web Speech is used where available and hidden where unsupported.
- The field-of-faces interface is a canvas-driven route visualization with a shared portrait treatment for photos and monograms. The same route component appears across the run, stage view, receipt, and link pages.
- The agent service is TypeScript on Node, persisted in SQLite, with Server-Sent Events for quest progress. It structures the ask, ranks the route, writes signed invite links, records events, and exposes `/metrics` for per-call latency.
- The Django/DRF backend, served over ASGI, implements the shared contract, QuestMaster screening, contact import, Scout/Helper link APIs, state machines, timeouts/stand-ins, QR/PIN check-in, completion, and reward ledger. The web can run against it with `ONEAWAY_BACKEND=django`.
- Claude Haiku 5.5 through OpenRouter structures asks and drafts short lines. Claude Sonnet 5.5 through OpenRouter ranks candidates. The Grok CLI can add public profile context. ElevenLabs can voice the agent through a server proxy; without a key, browser speech is used.
- Scout and Helper links are signed, expiring, role-specific, and zero-install. Acceptance is atomic so two Helpers cannot claim the same active route.
- When stand-in mode is enabled, an AI stand-in can answer a Scout vouch or Helper acceptance only inside the disclosed time window. The event log records the actor. The agent demo screens do not mark it; the Django screens do.
- PIN check-in validates the active route in agent human mode; Django also supports a QR check-in page. Both sides use the mode's intended confirmation path; the PIN is not presented as proof of quality or fraud prevention.
- Rewards use explicit currency, integer cents, and a visible split. The hackathon money path is Stripe test mode only: test payment method, no real money, test-mode Transfers to the Helper and Scout test accounts, and a ledger-only split if Stripe errors.
- The browser never receives the contact book. The stream is redacted to names, roles, reasons, links needed for the demo, and outcome state.

## Challenges we ran into

The core product challenge was designing for trust without creating friction. A Scout should not need repeated setup, a Helper should not need an install, and neither should be asked to expose their whole network to the requester. At the same time, OneAway has to preserve provenance: who asked, who vouched, whether a vouch or acceptance was human or an AI stand-in, who accepted, and what outcome both people confirmed.

The engineering challenge was making a multi-party, real-world flow deterministic. AI can suggest a route or play a demo stand-in, but expiry, token redemption, first acceptance, invalid state transitions, PIN attempts, cancellation, completion, and reward allocation cannot be probabilistic.

Real build evidence:

- A live smoke run completed while silently using recordings for two stages: OpenRouter returned an empty draft result, and Grok timed out. The draft model was separated from the ranking model, provider errors were logged, Grok's reasoning effort was reduced, and Grok was moved beside the visible run with its own 30-second budget.
- Mobile testing exposed real tap and reliability failures: double taps could show “Already taken,” taps before hydration did nothing on slow links, and backgrounded phones could hold half-dead streams. The fixes included idempotent accept/check-in handling, hydration guards, double-tap guards, safe-area/touch hardening, and stream reconnection on visibility/pageshow/online events.
- A fast scripted Django run exposed a 24-second gap between the Helper's yes and the PIN appearing because the requester screen was still playing earlier reveal pacing. The stream reader now reads ahead in human mode, drops remaining holds after a real yes, and cuts a running reveal quickly.
- Stripe's sandbox first refused to create connected accounts because Connect was not enabled. The product treated that as an explicit ledger-only path instead of pretending the $16/$4 Transfers happened. Connect is now enabled and the Transfers are verified in test mode; the ledger-only path remains the fallback if Stripe errors.
- The backend still has visible gaps, documented in `submission/backend-gaps.md`: the Helper's name is limited before acceptance in some states, and some decline/replacement branches cannot rewind the run screen. Jimmy's Django Stripe hold/capture/Connect work has landed (#37, #38; PR #34 was closed as superseded), but the demo runs on the agent stack and Django is the backup.

## Accomplishments that we're proud of

Verified rehearsal accomplishments:

- The stable demo is reproducible: `npm run smoke` passed 8/8 checks from a fresh clone in 34.7 seconds, including booting its own stack and building the production web app once.
- The agent human-mode flow passed four browser-driven end-to-end runs in 28.6–34.7 seconds, with a real Helper-phone accept and PIN check-in path in the emulation context.
- The Django stack passed a complete browser-driven quest with Scout, Helper, PIN, both confirmations, and receipt.
- The mobile reliability suite passed after fixes for double taps, offline/reconnect behavior, hydration timing, slow 3G, touch targets, safe areas, and missing Web Speech support.
- The design system holds together across the requester, stage, loop, receipt, Scout, Helper, QR, and mobile pages. In headless Chrome on a laptop it sustained 60fps at 1280×800 and 60fps at 390×844 with 3x pixel density and 4x CPU throttling; this was not measured on a physical phone.
- Stripe test mode was integrated honestly: a live sandbox PaymentIntent confirmed in 877 ms in the recorded check, and before Connect was enabled the ledger-only state was shown rather than hidden. Connect-enabled test Transfers are now verified.

Real-run accomplishments to insert only after they happen:

- `[[FILL: first true judged end-to-end accomplishment — exact human and AI stand-in steps]]`
- `[[FILL: first completed real-world favor or introduction and its concrete outcome]]`
- `[[FILL: exact demo metric — minutes/seconds, route length, number of devices]]`
- `[[FILL: design or reliability accomplishment observed in the room]]`

Even without inflated metrics, the accomplishment we are aiming to prove is simple: one person typed or spoke a real ask, the route went through someone they already knew, the responsive steps were honestly named as human or AI stand-in, the favor reached completion, and the receipt made the human path visible.

## What we learned

Verified build lessons:

- A live AI demo needs honest fallbacks. “The run finished” was not enough; we needed logs that showed whether each model call was live or recorded.
- Real-world mobile flow is the product. Double taps, hydration timing, browser storage, backgrounded tabs, screen lock, venue Wi-Fi, and slow networks matter as much as ranking quality.
- Face routing made the agent legible. People understand the product faster when they can watch a crowd narrow into a trusted route than when they read a list of tool calls.
- The under-the-hood loop view is useful as a second screen because the main screen can stay simple while judges can still inspect what the agent did.
- Stripe test mode is easy to overstate. The honest language is precise: state exactly what the receipt shows: PaymentIntent confirmed, test Transfers made (or split recorded only, if Stripe errored).

Insert only lessons supported by the judged run:

- `[[FILL: what happened when Rythm Panchal received or was represented on the Scout step]]`
- `[[FILL: what confused or reassured Runbo Li on the Helper step]]`
- `[[FILL: whether the reward, specificity, time limit, or personal vouch mattered most in the test]]`
- `[[FILL: whether naming an AI stand-in increased or reduced trust in the demo]]`
- `[[FILL: what we would change after watching someone use it]]`

Our design hypothesis is that people respond better to a specific, time-boxed favor from someone they trust than to a cold networking request. The submission should only claim this as validated if the real test evidence supports it.

## What's next for OneAway

OneAway is designed to continue after the hackathon:

- Broader permissioned contact import and richer user-controlled relationship context.
- Safer expansion and rerouting when a Scout declines or cannot find a fit, including the backend branches already documented as gaps.
- Payment-provider compliance review before any real disbursement, including connected accounts, fees, refunds, disputes, and regulation.
- Connect-enabled test evidence on the Django stack as well, before any Transfer claim there.
- Better abuse controls: rate limits, report/block flows, provenance audits, and anti-spam constraints.
- Clearer participant controls for when an AI stand-in is allowed, when it is forbidden, and how it is disclosed.
- Outcome history that improves future Scout ranking without turning people into a universal credit score.
- Focused pilots where small trusted networks already exist: builders, creator communities, campuses, events, and local neighborhoods.

The Monday-morning vision is not another place to browse profiles. It is a way to ask for a small piece of human help and actually reach the person who can provide it.

## Built with

Verify names against Devpost autocomplete before pasting:

- typescript
- python
- next.js
- react
- tailwind css
- node.js
- django
- django rest framework
- sqlite
- postgresql
- server-sent events
- openrouter
- anthropic claude haiku 5.5
- anthropic claude sonnet 5.5
- grok
- elevenlabs
- stripe test mode
- supabase
- pydantic ai
- playwright
- gsap
- 21st.dev
- `[[FILL/VERIFY: every AI coding or generation tool used, as required by the rules]]`
- `[[FILL/VERIFY: design/prototyping tools actually used]]`

## Links to add

- Public GitHub repo: `[[FILL: public repo URL]]`
- Horizontal demo video, 2 minutes max: `[[FILL: YouTube/Instagram/LinkedIn/X URL]]`
- Build-in-public index or final post, if useful: `[[FILL: URL]]`
