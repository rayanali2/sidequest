# OneAway — 2-minute horizontal submission video

Target: **120 seconds max, 16:9 horizontal**. Show the product working, not just people talking. Use real names only with consent. Blur or crop private phone numbers, contact lists, tokens, messages, and faces without permission. The product frames carry no AI, simulated or test-money labels, so do not add overlays on them: say that the reward is Stripe test mode (test card, no real money) in the voiceover where the amount appears, and the Devpost text says it too. Do not call a ledger split a Transfer unless the receipt shows real test-mode `tr_...` Transfer ids.

Demo cast: Emma is the requester, Liam Patel of Northwind Labs is the Scout, and Sofia Reyes, CEO of Northwind Labs, is the Helper. Emma knows both personally. Both are pre-arranged, consenting participants. If Liam's vouch or Sofia's acceptance is answered by AI, narrate **AI stand-in** at that step; never make an AI-written answer sound human.

## Mode truth before filming

Choose the mode before the take and label the edit accordingly:

- **Stable simulated rehearsal (`agent/` default):** AI stand-ins answer responsive steps and the run reaches the receipt. Useful as backup footage, never represented as a fully human run.
- **Stage default (`agent/` simulated, phone takeover):** a person scans the QR on `/stage/<questId>`, taps yes (the phone floods green) and checks in with the PIN; no stand-in answers for them. The agent stack has no Scout page, so Liam's vouch is an AI stand-in. With nobody scanning, Sofia's yes is a stand-in too.
- **Agent human mode:** Sofia's phone accept and PIN check-in are real; no stand-in accepts or checks in. Liam's vouch is still an AI stand-in.
- **Django mode:** Scout (`/s/<token>`), Helper (`/h/<token>`), and QR (`/c/<code>`) pages can all be driven by people when the backend is rehearsed. Tests used fixtures/dev auth; say so if that matters in the evidence caption.

## Devices and capture plan

- **Camera A — main phone, horizontal:** wide/medium shots of Emma, Jimmy, Liam Patel, Sofia Reyes or the phones representing them, the meetup/introduction moment, and closing team shot.
- **Requester device — laptop or phone:** screen recording of type-or-voice ask entry, one-action dispatch, the field-of-faces route, invite/QR or PIN, and receipt. Use the largest text/browser zoom that remains realistic.
- **Second screen:** screen recording or over-the-shoulder shot of `/loop/<questId>` while the run is live. If the second screen is not available in the final take, record a clean insert of the loop view afterwards from the same quest. `/stage/<questId>` is the alternative room view.
- **Scout device — Liam Patel's phone when they vouch live on Django:** screen recording if easy; otherwise Camera A over-the-shoulder horizontal shot with private data hidden. If the vouch is an AI stand-in, capture the invite card with the vouch and narrate that it is a stand-in.
- **Helper device — Sofia Reyes's phone when they accept live:** screen recording or over-the-shoulder shot of the zero-install accept screen and PIN entry. If the acceptance is an AI stand-in in simulated mode, capture the "Sofia said yes." screen and narrate that it is a stand-in. On a phone takeover, film the phone's green flood on yes.
- **Backup camera/laptop:** record the full rehearsal as a safety take before filming individual inserts.
- **Audio:** record voiceover after the run in a quiet corner; use live room audio only where it is intelligible.

Before filming, create one clean real run. Do not use fictional sample data in the final video unless it is visibly labeled as a backup/prototype. Record which steps were human and which were AI stand-ins immediately after the run so the edit cannot mislabel them.

## Pre-show / pre-filming checklist

- [ ] Run `npm run smoke` once on the filming machine and record the result: Dev laptop, 2026-12-05 19:12 UTC: passed 8/8 in 26.7 s. Still to do on the filming machine: `[[FILL: result, seconds, date/time on the filming machine]]`. The dev laptop's later result, 2026-12-05 on `912e1a2`: `npm run smoke` 13/13 in 27.6 s, `smoke:takeover` 10/10, `e2e:sound` 4/4.
- [ ] Open the Helper page, and for Django the Scout and `/c/<code>` pages, once on a real iPhone in the browser that will be used: `[[FILL: phone/browser/result]]`.
- [ ] Set Auto-Lock to Never on the Helper phone and any Scout/QR phone used. The in-page keep-awake fallback is not proven on real iPhone Safari.
- [ ] Test venue Wi-Fi for client isolation. If phone → laptop fails, use the hotspot and restart the agent with the hotspot LAN IP: `[[FILL: network decision]]`.
- [ ] Test voice entry on the exact browser/origin. If the mic is missing or unreliable, type the ask in the final take.
- [ ] Confirm the take's receipt shows two `tr_...` test Transfers. If Stripe errored, captions must say PaymentIntent confirmed and split recorded, not Transfers made.

## Shot list and script

| Time | Visual / device | Voiceover / on-screen text |
|---:|---|---|
| **0:00–0:08** | **Camera A horizontal:** Rayan walking into venue alone or approved reenactment/photo. Keep it honest and label reenactment if used. | “I came to HackAI Toronto solo. The people I knew already had teams.” |
| **0:08–0:16** | **Camera A:** Jimmy and Rayan meeting/working together; real footage preferred. | “Jimmy had arrived solo too. We met here and started building.” |
| **0:16–0:22** | **Camera A or title card:** black/warm title card: **OneAway** / “You're closer than you think.” | “We came looking for teammates. We realized the people we know can unlock the people and opportunities we need.” |
| **0:22–0:30** | **Requester screen recording:** type the real ask, or press the mic and speak it if verified on that browser. Show fingers/keyboard briefly if it helps prove it is live. | “So OneAway starts with one concrete ask, typed or spoken. Not ‘network harder’ — a real human action, with a time and place.” On-screen text: `I want an intro to a CEO` / Toronto / this week. |
| **0:30–0:38** | **Requester screen:** reward, duration, location, one primary action. Press it in one continuous take. Tap the **CEO** chip, or type the ask. | “I press one action. OneAway structures the quest, sets the terms, and starts looking for the trusted path.” |
| **0:38–0:47** | **Requester screen:** the field of faces scans, candidates light up and fall away, the Scout locks in. Cut any private details. | “It does not scrape strangers or invent connections. Scouts onboard once and connect contacts with consent. Their contacts stay private to them and are never shown to me.” |
| **0:47–0:55** | **Second screen or insert:** `/loop/<questId>` with plan → act → observe cells and real timings. | “If you want the wiring, the loop view shows every model and tool call as it lands — live or recorded.” |
| **0:55–1:03** | **Scout step:** Liam Patel's phone if they vouch live on Django, or the invite card with the vouch (an AI stand-in) on the agent stack. Show the zero-install link/vouch interaction without exposing contacts. Add a small caption: `Pre-arranged consenting participants`. | Human version: “Liam Patel is my Scout. They vouch for the request and personally forward it to someone they know.” Agent version: “Liam's vouch is an AI stand-in in this agent stack; the Helper phone step is the human part.” |
| **1:03–1:10** | **Split screen or quick cuts:** Helper candidate evidence on requester screen + forwarded link arriving on Sofia Reyes's phone or the stand-in timer. | “Claude through OpenRouter ranks Helper candidates from Liam's own contacts. Grok can add public context. The human relationship is still the route.” |
| **1:10–1:20** | **Helper step:** Sofia Reyes's zero-install page, referral source, terms, accept button, and actual tap if human (the phone floods green on yes; the stage screen and the PIN follow); otherwise the "Sofia said yes." screen. | Human version: “Sofia Reyes, CEO of Northwind Labs, opens the link on their phone — no install — sees who sent it, what is needed, and accepts.” Stand-in version: “Sofia Reyes did not answer inside the simulated demo window, so this acceptance is an AI stand-in for Sofia.” |
| **1:20–1:30** | **Camera A horizontal:** real interaction or compressed CEO-introduction favor. Capture the reply, advice, next step, hands/screen/faces with consent. | “Then the important part happens: a real route produces help. In this run, `[[FILL: exact introduction, reply, advice, or next step]]`.” |
| **1:30–1:37** | **Requester + Helper devices:** PIN entered on agent human mode, or QR/PIN on Django; the mode's confirmations complete. On-screen state strip: created → scouting → vouched → accepted → checked in → completed. | “When the favor is done, the active route is checked in and the intended confirmations close the loop.” |
| **1:37–1:46** | **Requester screen:** completion timeline and receipt. Zoom into route and split. | “OneAway closes the loop. The receipt shows the path: me, Liam Patel, Sofia Reyes, the completed outcome, and the reward split.” |
| **1:46–1:52** | **Receipt close-up:** Helper 80%, Scout 20%. If the receipt shows `tr_...` ids, say the Transfers are test mode. If Stripe errored, say: PaymentIntent confirmed, split recorded, no Transfers this run. | “In this demo the reward is Stripe in test mode: `$20 CAD` total, split `$16` to the Helper and `$4` to the Scout. The PaymentIntent and the two Transfers are test mode. No real money moves.” |
| **1:52–2:00** | **Camera A:** Rayan and Jimmy together at Stan HQ, preferably with the product visible on a screen. End on title card. | “We came looking for teammates. We built a way to reach the right person through someone you already know. OneAway — you're closer than you think.” |

## Stand-in disclosure inserts

Record or capture these after the run, using the version that matches the actual events:

1. Human/human on Django: “Both Liam Patel's vouch and Sofia Reyes's acceptance came from the real participants.”
2. Agent human mode: “Sofia Reyes's acceptance and PIN check-in were human. Liam Patel's vouch was an AI stand-in because this agent stack has no Scout page.”
3. Scout stand-in only on Django: “Liam Patel's vouch was an AI stand-in; Sofia Reyes's acceptance was human.”
4. Helper stand-in only on Django: “Liam Patel's vouch was human; Sofia Reyes's acceptance was an AI stand-in.”
5. Both stand-ins / simulated mode: “Both Liam Patel's vouch and Sofia Reyes's acceptance were AI stand-ins. We are telling you instead of hiding it.”

If either stand-in was used, include the matching sentence in the final video either as voiceover or as a readable caption at the relevant step. If both were used, name both in the same sentence at least once.

## Required inserts before editing

Record these even if they do not all make the final cut:

1. One continuous 20–30 second requester take: type-or-voice ask entry → action press → field scan → Scout chosen → dispatch state. `[[FILL: footage file/timecode]]`
2. One continuous second-screen take: `/loop/<questId>` cells lighting up with the run. `[[FILL: footage file/timecode]]`
3. One continuous Scout take or stand-in capture: link open/vouch interaction → forward state, or the stand-in's invite card. `[[FILL: footage file/timecode]]`
4. One continuous Helper take or stand-in capture: link open → terms visible → accept (with the green flood), or the stand-in's "said yes" screen. `[[FILL: footage file/timecode]]`
5. One continuous completion take: PIN/QR → confirmations → receipt. `[[FILL: footage file/timecode]]`
6. One evidence close-up: timeline/event log, real feedback, or Stripe test-mode ids with private data hidden. `[[FILL: footage file/timecode]]`
7. One take of the stage screen with the Helper QR, and one of the no-match line ("Nobody one away yet.") from the Pastry chef chip. `[[FILL: footage file/timecode]]`
8. Five seconds of clean title card/end card for trimming. `[[FILL: footage file/timecode]]`

## Editing rules

- Keep total duration under 2:00; target 1:58 exported length.
- Export horizontal 16:9, ideally 1920×1080.
- Use captions for key lines because judges may watch without audio.
- Use real UI speed where possible; if a wait is trimmed, use a simple cut rather than fake progress.
- Do not add misleading “AI thinking” animations unless they reflect real processing.
- Do not claim the product caused the team to form.
- Do not make market-novelty claims.
- Do not imply a founder, organizer, CEO, or public figure endorsed OneAway unless they explicitly did and approved the usage.
- Disclose that Liam Patel and Sofia Reyes are pre-arranged, consenting participants if the final cut does not make that obvious.
- Say in the voiceover that the reward is Stripe test mode with a test payment method and no real money; add no label on the product frames.
- Do not say a Transfer happened unless the receipt shows real test-mode `tr_...` ids. Otherwise say PaymentIntent confirmed and split recorded.
- Never make an AI stand-in vouch or acceptance sound like it came directly from Liam Patel or Sofia Reyes.

## Post-production checklist

- [ ] Video is horizontal and under 2 minutes.
- [ ] First product screen appears by 0:22.
- [ ] Type-or-voice entry and the one-action dispatch are visible.
- [ ] Field-of-faces routing is visible.
- [ ] `/loop/<questId>` or `/stage/<questId>` is visible as the second-screen evidence view.
- [ ] Liam Patel and Sofia Reyes are correctly named and consented to the usage.
- [ ] Pre-arranged participant disclosure is present or obviously implied by the live-demo context.
- [ ] Scout vouch is described as human or AI stand-in accurately.
- [ ] Helper acceptance is described as human or AI stand-in accurately.
- [ ] If both responsive steps used stand-ins, both Liam Patel and Sofia Reyes are named in the disclosure.
- [ ] Zero-install Helper acceptance is visible when a human accept happened.
- [ ] PIN/QR and the mode's confirmations are visible.
- [ ] v5 state strip or narration uses created, scouting, vouched, accepted, checked in, completed.
- [ ] Outcome and reward split are visible, and the voiceover says Stripe test mode, test payment method, no real money.
- [ ] PaymentIntent/ledger/Transfer language matches the actual receipt.
- [ ] Public-video URL is ready for Devpost: `[[FILL: final video URL]]`
