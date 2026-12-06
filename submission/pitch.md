# OneAway — 4-minute live pitch

Tagline: **You're closer than you think.**

Cast key — edit this one line if the people change on the day: `[SCOUT]` = Rythm Panchal (Scout, Magic Hour, personally known to Rayan); `[HELPER]` = Runbo Li (Helper, CEO of Magic Hour, personally known to Rayan).

Roles: Rayan narrates and drives the requester flow; Jimmy handles service/evidence. When speaking, substitute the names from the cast key for `[SCOUT]` and `[HELPER]`. Both participants are pre-arranged and consenting. Never blur a human answer and an **AI stand-in**.

## Ground truth before speaking

- **Stage default:** `agent/` in simulated mode with the Helper QR on the second screen. A person who scans it and taps yes becomes the Helper and checks in with the PIN; with nobody, an AI stand-in answers and the run still reaches the receipt. The Scout's vouch is always an AI stand-in. The screens do not mark either: name them aloud.
- **Human mode:** `agent/` in `DEMO_MODE=human`. The Helper must use a real phone to accept and enter the PIN; nothing answers for them. The agent stack has no Scout page, so `[SCOUT]`'s vouch is an AI stand-in. The Django stack has real Scout (`/s/<token>`) and Helper (`/h/<token>`) pages when a both-human run is available.
- **What the room sees:** the requester types or speaks one ask; the screen becomes a field of faces; the route comes into focus through the Scout to the Helper. Open `/loop/<questId>` on a second screen for the under-the-hood plan → act → observe loop, or `/stage/<questId>` for the room-sized route view.
- **Stripe truth:** with an `sk_test_` key the agent confirms a $20 CAD Stripe test PaymentIntent with a Stripe test payment method. Stripe Connect is enabled on the sandbox, so completion makes two test-mode Transfers: $16 to the Helper and $4 to the Scout test account (verified on the agent stack; see `test-evidence.md`). If Stripe errors, the split stays in the ledger and no Transfers are made. Never call the split a real payout.
- **Asks:** four presets sit under the input: CEO (Rythm Panchal → Runbo Li), Designer (Jimmy Chung → Sammy), Video (Rythm Panchal → Nitya) and Pastry chef, which nobody fits and ends on "Nobody one away yet."
- **Rehearsal evidence you may use (2026-12-05, `912e1a2`):** `npm run smoke` passed 13/13 checks in 27.6 seconds; `e2e:mobile` 11/11, `smoke:takeover` 10/10, `e2e:sound` 4/4; one simulated run with a Stripe test key completed in 16.6 seconds with a 2000 CAD PaymentIntent and two Transfers (1600 and 400 cents). Fill real-room numbers only after the judged run.

## At the judging table (one laptop, one real iPhone)

The 4-minute stage script below is the long form. At a table the run is the cut here, about 5 minutes, and the click path, commands, fallbacks and rehearsal are in `demo-runbook.md` ("Stage plan"). Part 1 needs Jimmy's #95 (`make stage-demo`); until it is merged, say the same lines over the agent stack's CEO preset and name its AI stand-ins.

Rythm and Runbo are not in the room. Say it once, early, and do not blur it.

| Time | Beat | Say |
|---:|---|---|
| 0:00 | Ask the judge | “First name, and what do you do?” (Jimmy adds them. Say nothing about why.) |
| 0:20 | Story | “I came to HackAI alone. Jimmy did too. We found each other because someone was one away.” |
| 0:40 | Part 1: the real two-hop | “Three phones. I ask in the app for an intro to a CEO and hold the reward. Rythm vouches from her own contacts. Runbo says yes, we meet, he types the PIN.” |
| 2:40 | Disclosure | “Rythm and Runbo are not here. Jimmy played their phones. The ranking agent, the texts, the links, the PIN and the split were the product. The money is test money.” |
| 3:00 | Closer | “That was people we know. Now someone who is here.” Ask for exactly what the judge does. “Rayan, Jimmy, and you, <name>. Jimmy vouched in his own words. Scan this.” |
| 4:00 | PIN | “That was a real person on a real phone. Nothing answered for you.” Read the PIN; they type it. |
| 4:30 | Stripe | “Test mode: a $20 CAD test payment, then $16 to you and $4 to Jimmy as two test transfers. No real money moved.” |
| 5:00 | Close | “We came looking for teammates. We left with a way to reach the right person through someone you already know. OneAway: you're closer than you think.” |

If the judge does not tap, say so plainly and ask a second, willing person. If the dashboard has no transfers, say: “PaymentIntent confirmed; split recorded; no transfers this run.”

## Timing plan

| Time | Beat | Owner |
|---:|---|---|
| 0:00–0:30 | Solo story | Rayan |
| 0:30–0:50 | The need | Rayan |
| 0:50–2:35 | Live type-or-voice run | Rayan drives; Jimmy narrates state |
| 2:35–3:25 | AI, evidence, and real test results | Jimmy |
| 3:25–4:00 | Business, continuation, close | Rayan |

## Script

### 0:00–0:30 — Solo story

**Rayan:**

“I came to HackAI alone. The friends I expected to build with already had teams. Jimmy had arrived solo too.

We met here, started talking, and realized the theme was personal. We came looking for teammates. But the deeper problem is reaching the right person when you need them.

The people we know can unlock the people and opportunities we need. That is why we built OneAway.”

### 0:30–0:50 — Need

**Rayan:**

“Everyone knows this moment: you need someone to test your prototype, make a warm introduction, or give five honest minutes.

You do not need another directory. You need a trusted path. OneAway turns that path into one small, concrete quest.”

### 0:50–2:35 — Live type-or-voice run

Before this section, confirm the room can see the requester screen and the second screen. Put `/loop/<questId>` on the second screen if the run has already started; otherwise keep `/stage/<questId>` or the requester display mirrored until the quest id exists. Speak over the UI; do not wait silently.

**Rayan, 0:50:**

“We pre-arranged willing participants for a live-room demo, but routing, acceptance, check-in, and receipt are live product state. One real-world ask, typed or spoken.”

Tap **CEO**, or type or say it (the mic works where the browser supports Web Speech):

> “I want an intro to a CEO.”

Say the reward aloud ($20 CAD, test card, no real money); the screen shows only the amounts. Press the primary action once. A key press or tap before this starts the tones.

**Rayan, 0:58–1:12:**

“Watch the network become faces. OneAway structures the ask and scans people I know who onboarded. The crowd is not a contact list being exposed; it is the visual route narrowing toward one trusted path.”

**Jimmy, 1:12–1:27:**

“Created, then scouting. Claude ranks first-degree Scout candidates; `[SCOUT]` locks in. Then the agent ranks Helper candidates from `[SCOUT]`'s own contacts and shows why `[HELPER]` fits without exposing `[SCOUT]`'s contact book.”

**Rayan, 1:27–1:43:**

“`[SCOUT]`'s step is zero-install when the Django Scout page is used: vouch and forward. In the agent demo stack there is no Scout page, so this vouch is an AI stand-in for `[SCOUT]`. The screen does not mark it; I am telling you.”

Stage cue: on Django the Scout phone shows vouch/forward. On the agent stack the invite and the vouch appear under "Asking `[HELPER]`." with the Helper QR; put `/stage/<questId>` on the second screen so the room can scan.

**Rayan, 1:43–1:58:**

“`[HELPER]` sees who referred them, the ask, terms, and their share — then can accept from a zero-install phone page. Someone in this room can scan the code on the screen and be the Helper right now. If nobody does inside the window, an AI stand-in answers; in human mode nothing does.”

When a phone taps yes its screen floods green, the stage and requester screens say who said yes, and the PIN appears for the room to read out.

After the acceptance, use the one disclosure line that matches what happened:

- Both humans answered on Django: “Both the vouch and the acceptance just came from the real participants.”
- Agent human mode: “`[HELPER]`'s acceptance and PIN check-in were human; `[SCOUT]`'s vouch was an AI stand-in because this agent stack has no Scout page.”
- Only the Scout timed out on Django: “`[SCOUT]`'s vouch was an AI stand-in; `[HELPER]`'s acceptance was human.”
- Only the Helper timed out on Django: “`[SCOUT]`'s vouch was human; `[HELPER]`'s acceptance was an AI stand-in.”
- Both timed out / simulated mode with nobody scanning: “Both `[SCOUT]`'s vouch and `[HELPER]`'s acceptance were AI stand-ins; we are telling you instead of hiding it.”
- Simulated mode with a person on a phone: “`[SCOUT]`'s vouch was an AI stand-in. The person who just scanned the code was the Helper; they said yes and typed the PIN.”

**Rayan, 1:58–2:17:**

“This does not end with a match. Today's compressed favor is a CEO introduction: one reply, piece of advice, or next step. Then we check in together.”

Optional, if the clock allows (about 15 seconds): tap **Pastry chef**. “An ask nobody here can reach ends on one honest line, with no invite sent.”

Stage cue: in agent human mode the requester shows the PIN and the Helper enters it; in Django mode the requester can show the check-in QR beside the PIN. In Django mode both sides tap “It happened.” If the running build automates any part of check-in in simulated mode, do not call it a human confirmation; disclose the actor in the evidence beat.

**Jimmy, 2:17–2:35:**

“The deterministic state machine validated token, expiry, acceptance, check-in, and completion: created, scouting, vouched, accepted, checked in, completed. The receipt shows the path and the Stripe test-mode payment. The $20 CAD PaymentIntent is confirmed in test mode. Connect is enabled on this sandbox, so the $16 Helper / $4 Scout split goes out as two test-mode Transfers. Test card, no real money.”

### 2:35–3:25 — AI and evidence

**Jimmy:**

“OneAway uses AI for judgment help and deterministic code for trust.

Claude structures the quest, ranks Scouts, and ranks Helpers. Grok can add public context. ElevenLabs or browser speech gives the agent a voice. The loop view on the second screen shows the plan, act, observe cells and the real tool timings. Acceptance validity, expiry, tokens, completion, and rewards stay server-side.

The stable rehearsal proof is `npm run smoke`: one command boots the agent and production web build, drives three browser contexts with real clicks and taps, and passed 13/13 checks in 27.6 seconds on the dev laptop, including the no-match ask. The phone takeover, the mobile reliability suite and the sound check passed too. A simulated run with a Stripe test key made one 2000 CAD PaymentIntent and two Transfers, $16 and $4. The Django browser-driven run also passed end to end.

The remaining gaps are explicit: real iPhone Safari still needs a pre-show check, venue Wi-Fi client isolation can block phone-to-laptop traffic, Auto-Lock can put the Helper phone to sleep, live model latency was not measured without keys.”

Then fill the real-room evidence only if it happened:

“In our judged real run, `[[FILL: number]]` devices completed in `[[FILL: measured time]]`; Helper acceptance took `[[FILL: measured time]]`; the favor was `[[FILL: real outcome]]`; the next step was `[[FILL: real feedback, with permission]]`. Human steps: `[[FILL: exact human steps]]`. AI stand-in steps: `[[FILL: exact stand-in steps or none]]`. Money: Stripe test mode, test card, no real money; PaymentIntent confirmed, split recorded, test Transfers as shown on the receipt.”

If time is tight, replace that evidence paragraph with:

> “The proof is not that AI found a profile; it is that a real route moved through someone we knew, every AI stand-in was named, and the ask reached completion.”

### 3:25–4:00 — Business and close

**Rayan:**

“OneAway is the trusted completion layer for small human favors. Builders need feedback. Creators need introductions and local help. Communities already have trust; they need a way to route it into action.

The model can be a transparent fee only when a rewarded quest completes. Next is broader permissioned contact import, stronger safety, compliant payments beyond Stripe test mode, and pilots with builder, creator, campus, and event communities.

We came looking for teammates. We are leaving with a way to reach the right person through someone you already know.

OneAway — you're closer than you think.”

## 30-second backup lines for live-demo stalls

Use only when the matching failure happens. Never pretend a recording or sample is live.

### A. Service or create-quest action stalls

“Live software is doing what live software does. While Jimmy reloads the service, the key point is that this is not a chatbot demo. OneAway writes a structured request into a deterministic state machine: created, scouting, vouched, accepted, checked in, completed. The one action starts that state machine, and every later transition has a human confirmation, an AI stand-in we name aloud where stand-in mode is enabled, or explicit expiry. If the service recovers, we continue live; if not, I will show the recorded run of the same flow and label it as recorded.”

### B. Scout ranking or OpenRouter response is slow

“The AI is the probabilistic part by design, so the product does not depend on it for correctness. It helps formulate the ask, rank plausible first-degree Scouts, and rank Helper candidates from the Scout's own contacts through OpenRouter. In rehearsal an empty OpenRouter result and a Grok timeout were real failures; the system now uses bounded timeouts and recorded fallbacks while logging that a fallback happened. AI assists the route; it does not certify trust.”

### C. Scout link does not open or forward

“This is why the Scout experience is zero-install and copyable. If a share sheet or carrier link fails, the fallback is a plain signed URL copied into any messaging channel the Scout already uses. The link is scoped to one quest and one role, expires, and never exposes the Scout's contacts to the requester. We are not asking the Scout to hand over their network; we are asking one human judgment: who do you know who can actually help?”

### D. Helper does not accept quickly

“A non-instant answer is real behavior, not a product failure. The quest is time-boxed, and OneAway has bounded rerouting: if the first Helper declines or does not answer, the route expires and the Scout or requester can try another fit. In this pre-arranged live-room demo, an AI stand-in may answer for the Helper only inside the simulated-mode window, and we say so. A person who scans the QR in that window is the Helper instead. In human mode no stand-in accepts. If neither the human nor the labeled stand-in path lands soon, I will show the state timeline and then the recorded completion.”

### E. QR or PIN check-in fails

“The check-in connects the active route to the intended confirmation path; it is not proof that the work was good and it is not a fraud-proof identity system. In agent human mode the PIN is the check-in path. Where the Django QR is used and camera scanning fails, the PIN is the intended fallback. If PIN entry also fails because of network state, the honest thing is to show the pending state rather than mark it complete.”

### F. Receipt or reward split does not render

“The reward is intentionally explicit and boring: integer cents, one currency, and a split shown before dispatch. In this demo the Stripe PaymentIntent is test mode with a Stripe test payment method — no real money moves. Connect is enabled on the sandbox, so the split goes out as two test-mode Transfers; if Stripe errors it stays a ledger record. If the receipt UI stalls, the underlying event log still records the route: requester, Scout vouch, Helper acceptance, check-in, and completion.”

### G. Wi-Fi drops completely

“We planned for venue Wi-Fi failure because this product is meant for real places. First we switch the demo phones to the hotspot. If the hosted service is unreachable, we use the local/static fallback only as an illustrated backup and say so. The recorded run is not hidden as live; it is evidence of the last verified end-to-end rehearsal. The product claim is the same either way: a real two-hop route, a human or a named AI stand-in at the responsive steps, a real completed favor, and a visible outcome.”

## Speaker reminders

- Do not claim OneAway caused Rayan and Jimmy to meet.
- Do not make market-novelty claims.
- Do not call a pre-arranged participant random or unsolicited.
- Do not call Stripe test-mode money real money; say test card, no real money.
- Do not say the $16/$4 Transfers happened unless the receipt shows `tr_...` ids. If Stripe errored, say PaymentIntent confirmed and split recorded.
- Say “AI stand-in” whenever `[SCOUT]`'s vouch or `[HELPER]`'s acceptance was answered by AI. The screens do not.
- In agent human mode, do not claim a human Scout vouch: that stack has no Scout page.
- Do not read implementation details while the screen is progressing.
- If the demo finishes early, spend the extra time on the real outcome and exact evidence timeline.
