# OneAway — 4-minute live pitch

Tagline: **You're closer than you think.**

Cast key — edit this one line if the people change on the day: `[SCOUT]` = Rythm Panchal (Scout, Magic Hour, personally known to Rayan); `[HELPER]` = Runbo Li (Helper, CEO of Magic Hour, personally known to Rayan).

Roles: Rayan narrates and drives the requester flow; Jimmy handles service/evidence. When speaking, substitute the names from the cast key for `[SCOUT]` and `[HELPER]`. Both participants are pre-arranged and consenting. If `[SCOUT]`'s vouch or `[HELPER]`'s acceptance is answered by AI because the human timed out, call it an **AI stand-in** at that moment; never blur the difference.

## Timing plan

| Time | Beat | Owner |
|---:|---|---|
| 0:00–0:30 | Solo story | Rayan |
| 0:30–0:50 | The need | Rayan |
| 0:50–2:35 | Live one-button run | Rayan drives; Jimmy narrates state |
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

### 0:50–2:35 — Live one-button run

Before this section, confirm the room can see the requester screen and at least one phone. Speak over the UI; do not wait silently.

**Rayan, 0:50:**

“We pre-arranged willing participants for a live-room demo, but routing, acceptance, check-in, and receipt are live. One real-world ask, one button.”

Type or reveal the preset ask, then press the primary action:

> “I want an intro to a CEO in Toronto this week. $20 CAD in Stripe test mode — test card, no real money.”

**Rayan, 0:58–1:12:**

“OneAway structures the ask and chooses a Scout from people I know who onboarded. Scouts connect contacts once, with consent; those contacts stay private to the Scout and are never shown to me.”

**Jimmy, 1:12–1:27:**

“Created, then scouting. OpenRouter ranks Helper candidates from `[SCOUT]`'s own contacts and shows why `[HELPER]` fits without exposing `[SCOUT]`'s contact book.”

**Rayan, 1:27–1:43:**

“`[SCOUT]`'s step is zero-install: vouch and forward. No download, no contact-book exposure to me, no mass message. If the human does not vouch in time, this line is an AI stand-in for `[SCOUT]`.”

Stage cue: Scout phone shows vouch/forward, or the screen shows the AI stand-in badge. Then Helper phone shows accept screen or the stand-in timer continues.

**Rayan, 1:43–1:58:**

“`[HELPER]` sees who referred them, the ask, terms, and their share — then can accept. If no phone answer arrives in time, the yes is an AI stand-in for `[HELPER]`.”

After the acceptance, use the one disclosure line that matches what happened:

- Both humans answered: “Both the vouch and the acceptance just came from the real participants.”
- Only the Scout timed out: “`[SCOUT]`'s vouch was an AI stand-in; `[HELPER]`'s acceptance was human.”
- Only the Helper timed out: “`[SCOUT]`'s vouch was human; `[HELPER]`'s acceptance was an AI stand-in.”
- Both timed out: “Both `[SCOUT]`'s vouch and `[HELPER]`'s acceptance were AI stand-ins; the product labels them instead of hiding them.”

**Rayan, 1:58–2:17:**

“This does not end with a match. Today's compressed favor is a CEO introduction: one reply, piece of advice, or next step. Then we check in together.”

Stage cue: requester shows QR/PIN; Helper scans or enters PIN. Both confirm. If the running build automates any part of check-in, do not call it a human confirmation; disclose the actor in the evidence beat.

**Jimmy, 2:17–2:35:**

“The state machine validated token, expiry, and both confirmations: created, scouting, vouched, accepted, checked in, completed. The receipt shows the path and Stripe test-mode split: $20 becomes $16 Helper, $4 Scout — test card, no real money.”

### 2:35–3:25 — AI and evidence

**Jimmy:**

“OneAway uses AI for judgment help and deterministic code for trust.

AI structures the quest, helps rank Scouts, and uses OpenRouter to rank Helpers from the Scout's contacts. In demo stand-in mode it can answer as Scout or Helper, but the actor is recorded and labeled. Acceptance validity, expiry, tokens, completion, and rewards stay server-side.

The evidence is the point. In our real test, `[[FILL: number]]` devices completed in `[[FILL: measured time]]`; Helper acceptance took `[[FILL: measured time]]`; the favor was `[[FILL: real outcome]]`; the next step was `[[FILL: real feedback, with permission]]`. Human steps: `[[FILL: exact human steps]]`. AI stand-in steps: `[[FILL: exact stand-in steps or none]]`. Money: Stripe test mode, test card, no real money.”

If time is tight, replace that evidence paragraph with:

> “The proof is not that AI found a profile; it is that a real route moved through someone we knew, every AI stand-in was labeled, and the ask reached completion.”

### 3:25–4:00 — Business and close

**Rayan:**

“OneAway is the trusted completion layer for small human favors. Builders need feedback. Creators need introductions and local help. Communities already have trust; they need a way to route it into action.

The model can be a transparent fee only when a rewarded quest completes. Next is broader permissioned contact import, stronger safety, compliant payments beyond Stripe test mode, and pilots with builder, creator, campus, and event communities.

We came looking for teammates. We are leaving with a way to reach the right person through someone you already know.

OneAway — you're closer than you think.”

## 30-second backup lines for live-demo stalls

Use only when the matching failure happens. Never pretend a recording or sample is live.

### A. Service or create-quest action stalls

“Live software is doing what live software does. While Jimmy reloads the service, the key point is that this is not a chatbot demo. OneAway writes a structured request into a deterministic state machine: created, scouting, vouched, accepted, checked in, completed. The one button starts that state machine, and every later transition has a human confirmation, a labeled AI stand-in where demo stand-in mode is enabled, or explicit expiry. If the service recovers, we continue live; if not, I will show the recorded run of the same flow and label it as recorded.”

### B. Scout ranking or OpenRouter response is slow

“The AI is the probabilistic part by design, so the product does not depend on it for correctness. It helps formulate the ask, rank plausible first-degree Scouts, and rank Helper candidates from the Scout's own contacts through OpenRouter, but a person can override the suggestion. If the model stalls, deterministic routing still works: the requester picks a Scout manually, signed links still go out, and expiry, acceptance, check-in, and completion remain server-controlled. AI assists the route; it does not certify trust.”

### C. Scout link does not open or forward

“This is why the Scout experience is zero-install and copyable. If a share sheet or carrier link fails, the fallback is a plain signed URL copied into any messaging channel the Scout already uses. The link is scoped to one quest and one role, expires, and never exposes the Scout's contacts to the requester. We are not asking the Scout to hand over their network; we are asking one human judgment: who do you know who can actually help?”

### D. Helper does not accept quickly

“A non-instant answer is real behavior, not a product failure. The quest is time-boxed, and OneAway has bounded rerouting: if the first Helper declines or does not answer, the route expires and the Scout or requester can try another fit. In this pre-arranged live-room demo, an AI stand-in may answer for the Helper only inside the disclosed demo window, and it is labeled AI stand-in. We do not fake a match. If neither the human nor the labeled stand-in path lands soon, I will show the state timeline and then the recorded completion.”

### E. QR or PIN check-in fails

“The check-in connects two confirmations to the same active route; it is not proof that the work was good and it is not a fraud-proof identity system. If camera scanning fails, the PIN is the intended fallback. If PIN entry also fails because of network state, the honest thing is to show the pending state rather than mark it complete. Completion requires both people to confirm the favor happened.”

### F. Receipt or reward split does not render

“The reward is intentionally explicit and boring: integer cents, one currency, and a split shown before dispatch. In this demo it is Stripe in test mode with a Stripe test card — no real money moves, and we never call that a real payout. If the receipt UI stalls, the underlying event log still records the route: requester, Scout vouch, Helper acceptance, check-in, and dual confirmation. The receipt is a view over those facts.”

### G. Wi-Fi drops completely

“We planned for venue Wi-Fi failure because this product is meant for real places. First we switch the demo phones to the hotspot. If the hosted service is unreachable, we use the local/static fallback only as an illustrated backup and say so. The recorded run is not hidden as live; it is evidence of the last verified end-to-end rehearsal. The product claim is the same either way: a real two-hop route, a visible human or labeled AI stand-in at the responsive steps, a real completed favor, and a visible outcome.”

## Speaker reminders

- Do not claim OneAway caused Rayan and Jimmy to meet.
- Do not make market-novelty claims.
- Do not call a pre-arranged participant random or unsolicited.
- Do not call Stripe test-mode money real money; say test card, no real money.
- Say “AI stand-in” whenever `[SCOUT]`'s vouch or `[HELPER]`'s acceptance was answered by AI.
- Do not read implementation details while the screen is progressing.
- If the demo finishes early, spend the extra time on the real outcome and exact evidence timeline.
