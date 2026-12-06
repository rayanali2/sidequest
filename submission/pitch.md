# OneAway — 4:00 table pitch

Tagline: **You're closer than you think.**

Rayan speaks every line. He operates the demo laptop, then his iOS simulator, then Adarsh's simulator. The judge operates the real iPhone. If Jimmy is at the table, Jimmy operates Adarsh's simulator from 2:10 and Rayan changes "I type" to "Jimmy types." Adarsh and Runbo Li are not in the room.

Before the judges sit: the laptop is on the web demo, the two simulators are up, and the deployed health checks in `demo-runbook.md` have passed. Do not start the quest until 0:20.

## Emergency card

Say these four sentences if the demo dies and there is no time to recover.

OneAway finishes one introduction through someone you already know: Rayan asks, Adarsh vouches from his own contacts, and the Helper says yes on a phone with no app. They check in with a PIN, both confirm, and the receipt splits a Stripe test reward, sixteen dollars and four, with no real money. The ranker may only choose people already in that graph, and today it is on the keyword fallback because the OpenRouter key is out of credits. The same system is already deployed, so Monday is permissioned contact import and one community that already trusts itself.

## The four minutes

| Time | Screen | Operator | Do | Say |
|---:|---|---|---|---|
| 0:00–0:20 | Demo laptop, requester home, quest not started | Rayan | Look at the judges. Do not tap. | "I came to HackAI alone. Jimmy did too. The person you need is usually one introduction away, through someone you already know. OneAway finishes that introduction. You will see it twice: once on this laptop, then on three phones, and one of them is yours." |
| 0:20–0:35 | Demo laptop | Rayan | Tap the CEO chip. Press the one action. Leave the mic alone. | "One ask. An introduction to a CEO." |
| 0:35–1:05 | Demo laptop, field of faces | Rayan | Let the crowd thin. Point when Adarsh locks, then Runbo Li. Do not narrate the drifting lines as people being scored. | "The crowd is the wait. The person who locks is the result. Adarsh, a software engineer at Magic Hour, then Runbo Li, the CEO. On this laptop the vouch is an AI stand-in. The screen will not say so. The reward is Stripe test mode. No real money." |
| 1:05–1:15 | Demo laptop, receipt | Rayan | Leave the receipt up. | "Rayan, Adarsh, Runbo. Sixteen dollars to the Helper, four to the Scout, test mode." |
| 1:15–1:30 | Turn from the laptop to the two simulators. The laptop stays on the receipt. | Rayan | One gesture from the laptop to simulator 1, simulator 2, and the judge's phone. | "That was the picture, and those laptop answers were stand-ins. This is the deployed product. I am on my phone. This second phone is Adarsh's page. Adarsh is not here. Your phone is Runbo. You are." |
| 1:30–2:10 | Rayan's iOS simulator | Rayan | New quest. Type `I want an intro to a CEO`. Cash, 20. Find my person. Hold. If the timeline sits on ranking, keep the next line going. Do not restart. | "Same sentence. Twenty dollars. The split is on the screen before I hold it: sixteen and four. This is a Stripe test hold, before anyone is contacted. The OpenRouter key is out of credits, so the rank you are waiting on is keyword matching. It can only offer someone already in Adarsh's contacts." |
| 2:10–2:40 | Adarsh's simulator | Rayan, or Jimmy if he is there | Open the Scout link. Runbo is already the suggested contact. Type one honest line. Vouch. Copy the link. The QR window updates from that copy. | "Runbo is who it offered, from Adarsh's own contacts. I type one vouch and copy the link. My requester screen never received that contact book." |
| 2:40–3:20 | Judge's iPhone | Judge | They scan the QR on the laptop window. They read the page. They tap **Yes, I'll help**. Rayan reads the PIN off his simulator. The judge types it, taps **Check in**, then **It happened**. Rayan taps **It happened** on his simulator. | "Scan this. No app, no account. Read who sent it. If you will do the favor, tap yes." After the phone goes green: "That yes was you. Nothing answered for you. Type this PIN, then tell the page it happened. I will too." |
| 3:20–3:40 | Rayan's simulator, receipt | Rayan | Open **Receipt**. Point at the path and the split. Do not open a Stripe dashboard unless the `tr_` ids are already on screen. | "The receipt is the path: me, Adarsh, and you. Test mode. Sixteen to the Helper, four to the Scout. No real money moved." |
| 3:40–4:00 | Any screen, then the judges | Rayan | Stop tapping. Hand the phone back if they offer it. | "Monday is this system, and it is already deployed. Next is permissioned contact import, and one community that already trusts itself. We came looking for teammates. You're closer than you think." |

## When something fails

Say the failure in one sentence, then take the matching path. Do not rebuild a service while the judges wait.

| What failed | Say | Do |
|---|---|---|
| Deployed site down (`/api/health` is not ok) | "The VM is down. This next pass is the same app on the laptop." | Skip `STAGE_MODE=live`. Use the local phone path in `demo-runbook.md`. The web picture on the laptop can still play. |
| The judge's phone will not open the link | "The camera missed. I am opening Runbo's page here, and I will say so." | Paste the copied Helper link into a browser on the laptop and let the judge tap there. If that also fails, play Jimmy's iOS recording from the Scout send through the receipt and say it is a recording. |
| Ranking never returns | "The model is unavailable. The product is supposed to fall back to keywords, and it has not. I will not invent a route." | Show the laptop receipt from 1:05 and read the emergency card. Do not type a Helper by hand and call it the ranker. |
| The judge will not tap | "You do not have to. I need a yes from a person, and nothing in the product will answer for you." | Ask one other willing person. Do not let a stand-in finish a route you just assigned to someone in the room. |
| The receipt has no `tr_` ids | "Payment confirmed, split recorded, no transfers on this run. Still test mode. Still no real money." | Point at the split on the receipt and stop. Do not invent transfer ids. |

## Lines that are easy to get wrong

- The drifting faces are the wait. The lock is the result.
- Do not say the iOS app looks like the web. The web carries the field. The phone carries the real quest.
- Do not say ElevenLabs spoke. Voice is off. Tones are optional and stay quiet under the pitch.
- Do not say this demo caused Rayan and Jimmy to meet.
- Adarsh and Runbo agreed to be the cast. They are not in the room.
