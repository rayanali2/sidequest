# OneAway — 4-minute live pitch

Tagline: **You're closer than you think.**

Roles: Rayan narrates and drives the requester flow; Jimmy handles service/evidence. Replace `[SCOUT]` and `[HELPER]` only with real participants who consented. If the reward is sandboxed, say “simulated” every time money appears.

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

“Here is the whole product: one real-world ask, one button.”

Type or reveal the preset ask, then press the primary action:

> “Need someone who has shipped a consumer product to test my onboarding for five minutes at Stan HQ today. $20 CAD simulated reward.”

**Rayan, 0:58–1:12:**

“OneAway structures the request and looks only at people I actually know. It is not scraping strangers or inventing relationships.”

**Jimmy, 1:12–1:27:**

“The system picked `[SCOUT]` as a first-degree Scout and shows the evidence. Grok helps narrow the right Helper from context the Scout chooses to share, but the human Scout still vouches and forwards the link.”

**Rayan, 1:27–1:43:**

“[SCOUT] opens a zero-install link, writes why this person fits, and forwards it. No download. No address-book upload. No mass message.”

Stage cue: Scout phone shows vouch/forward. Then Helper phone shows accept screen.

**Rayan, 1:43–1:58:**

“This is `[HELPER]`'s phone. They see who referred them, what I need, where, how long, and their share — then accept. That is the moment: someone I did not know said yes because someone I do know vouched.”

Stage cue: Helper accepts and comes over or performs the compressed favor.

**Rayan, 1:58–2:17:**

“This does not end with a match. `[HELPER]` actually helps. Today they are giving one real piece of onboarding feedback. When the favor is done, we check in together.”

Stage cue: requester shows QR/PIN; Helper scans or enters PIN. Both confirm.

**Jimmy, 2:17–2:35:**

“The state machine validated the active route, token, expiry, and both confirmations. The receipt shows the real path — requester, Scout, Helper — plus the outcome and simulated split: $20 becomes $16 for the Helper and $4 for the Scout.”

### 2:35–3:25 — AI and evidence

**Jimmy:**

“OneAway uses AI for judgment help and deterministic code for trust.

AI structures the quest, ranks first-degree Scouts, uses Grok to assess the route, checks the vouch, and summarizes the outcome. It does not control acceptance, expiry, tokens, completion, or rewards. Those are explicit server-side state.

The evidence is the point. In our real test, `[[FILL: number]]` devices completed the route in `[[FILL: measured time]]`; the Helper accepted in `[[FILL: measured time]]`; the favor was `[[FILL: real outcome]]`; and the feedback was `[[FILL: real feedback, with permission]]`. Live: `[[FILL: live components]]`. Simulated: `[[FILL: simulated components]]`.”

If time is tight, replace that evidence paragraph with:

> “The proof is not that AI found a profile; it is that a real person accepted through someone we knew and completed the ask.”

### 3:25–4:00 — Business and close

**Rayan:**

“OneAway is the trusted completion layer for small human favors. Builders need feedback. Creators need introductions and local help. Communities already have trust; they need a way to route it into action.

The model can be a transparent fee only when a rewarded quest completes. Next is permissioned contact import, stronger safety, compliant payments, and pilots with builder, creator, campus, and event communities.

We came looking for teammates. We are leaving with a way to reach the right person through someone you already know.

OneAway — you're closer than you think.”

## 30-second backup lines for live-demo stalls

Use only when the matching failure happens. Never pretend a recording or sample is live.

### A. Service or create-quest action stalls

“Live software is doing what live software does. While Jimmy reloads the service, the key point is that this is not a chatbot demo. OneAway writes a structured request into a deterministic state machine: created, scouting, nominated, accepted, checked in, completed. The one button starts that state machine, and every later transition has a human confirmation or explicit expiry. If the service recovers, we continue live; if not, I will show the recorded run of the same flow and label it as recorded.”

### B. Scout ranking or Grok response is slow

“The AI is the probabilistic part by design, so the product does not depend on it for correctness. It helps formulate the ask and rank a few plausible first-degree Scouts, but a person can override the suggestion. If the model stalls, deterministic routing still works: the requester picks a Scout manually, signed links still go out, and expiry, acceptance, check-in, and completion remain server-controlled. AI assists the route; it does not certify trust.”

### C. Scout link does not open or forward

“This is why the Scout experience is zero-install and copyable. If a share sheet or carrier link fails, the fallback is a plain signed URL copied into any messaging channel the Scout already uses. The link is scoped to one quest and one role, expires, and never exposes the requester's contact list. We are not asking the Scout to upload their network; we are asking one human judgment: who do you know who can actually help?”

### D. Helper does not accept quickly

“A non-instant answer is real behavior, not a product failure. The quest is time-boxed, and OneAway has bounded rerouting: if the first Helper declines or does not answer, the route expires and the Scout or requester can try another fit. We do not fake a match. In a live room, we pre-arranged a willing participant for reliability, but the link, acceptance, check-in, and receipt are real. If acceptance does not land soon, I will show the state timeline and then the recorded completion.”

### E. QR or PIN check-in fails

“The check-in connects two confirmations to the same active route; it is not proof that the work was good and it is not a fraud-proof identity system. If camera scanning fails, the PIN is the intended fallback. If PIN entry also fails because of network state, the honest thing is to show the pending state rather than mark it complete. Completion requires both people to confirm the favor happened.”

### F. Receipt or reward split does not render

“The reward is intentionally explicit and boring: integer cents, one currency, and a split shown before dispatch. In the hackathon demo it is a labeled sandbox ledger unless the final screen says otherwise; we are not presenting test money as real money. If the receipt UI stalls, the underlying event log still records the route: requester, Scout nomination, Helper acceptance, check-in, and dual confirmation. The receipt is a view over those facts.”

### G. Wi-Fi drops completely

“We planned for venue Wi-Fi failure because this product is meant for real places. First we switch the demo phones to the hotspot. If the hosted service is unreachable, we use the local/static fallback only as an illustrated backup and say so. The recorded run is not hidden as live; it is evidence of the last verified end-to-end rehearsal. The product claim is the same either way: a real two-hop route, a real completed favor, and a visible outcome.”

## Speaker reminders

- Do not claim OneAway caused Rayan and Jimmy to meet.
- Do not call a pre-arranged participant random or unsolicited.
- Do not call sandbox money real.
- Do not read implementation details while the screen is progressing.
- If the demo finishes early, spend the extra time on the real outcome and exact evidence timeline.
