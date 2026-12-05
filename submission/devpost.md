# OneAway — Devpost draft

_Internal note — do not paste this paragraph into Devpost._ Fill every `[[FILL...]]` blank with evidence from a real test before pasting. Delete bracketed verification notes only after confirming them against the final build. Do not replace blanks with invented numbers, quotes, or outcomes. Before pasting, confirm which Scout and Helper steps were human and which were AI stand-ins, then state that breakdown exactly.

## Project name

OneAway

## Short description

OneAway turns one real-world ask into a trusted two-hop introduction: someone you know finds the person who can help, they accept on a zero-install link, and the reward split appears when the favor is completed. You're closer than you think.

## Inspiration

Rayan arrived at HackAI Toronto solo. Jimmy arrived solo too. We met while looking for teammates and started talking about a familiar problem: the hardest part of building is often not writing software — it is reaching the one person who can test it, open a door, or give you five honest minutes.

We came looking for teammates. We realized the people we know can unlock the people and opportunities we need.

Most networking tools stop at a profile, a search result, or an introduction request. We wanted the opposite: a small, concrete, time-boxed ask that moves through a trusted human path and ends with a real-world outcome.

## What it does

OneAway lets a requester type one specific ask and press one button.

The system structures the request, chooses a small set of first-degree Scouts from people the requester knows, and helps a Scout identify someone in the Scout's own network who can actually help. Scouts onboard once and connect contacts with consent. Those contacts stay private to the Scout and are never shown to the requester.

OpenRouter ranks Helper candidates from the Scout's own contacts. The Scout personally vouches and forwards a zero-install link. The Helper opens it on their phone, sees who referred them, what is being asked, when and where, and what reward share is offered, then accepts or declines.

The quest then moves through explicit states: created, scouting, vouched, accepted, checked in, completed. For the live in-person flow, the requester and Helper meet, complete the favor, and check in together with an expiring QR/PIN flow. Both sides confirm completion. OneAway then shows the outcome timeline and the reward split — for example, a $20 CAD reward in Stripe test mode can appear as $16 to the Helper and $4 to the Scout, using a Stripe test card with no real money moving.

The point is not a match. The point is a completed human outcome.

Demo cast disclosure to verify and paste with the final evidence:

In the demo scenario, Rayan asks for an introduction to a CEO. The route is Rayan → Rythm Panchal, a Magic Hour Scout Rayan knows personally → Runbo Li, CEO of Magic Hour and a Helper Rayan also knows personally. Rythm and Runbo are pre-arranged, consenting participants because a live room demo cannot wait for cold outreach. The routing, signed links, state transitions, check-in, and receipt are real product flow. If Rythm's vouch or Runbo's acceptance does not arrive inside the demo window, OneAway may answer with an explicitly labeled AI stand-in; the final submission evidence states exactly which steps were human and which were AI stand-ins.

Real-test evidence to insert before submission:

- First real end-to-end run: `[[FILL: date/time and duration from created to completed]]`
- Time from Scout vouch to Helper accept: `[[FILL: measured time]]`
- Human participant steps: `[[FILL: exact steps performed by Rythm Panchal and Runbo Li]]`
- AI stand-in steps: `[[FILL: exact steps labeled AI stand-in, or “none”]]`
- Real favor completed: `[[FILL: exactly what the Helper did or what introduction/next step happened]]`
- Most useful real feedback or next step received: `[[FILL: one concrete sentence or paraphrase, with permission]]`
- What was live vs test-mode: `[[FILL: precise label — e.g. contacts/routing/messages/check-in live; reward in Stripe test mode with test card and no real money]]`

## How we built it

OneAway separates probabilistic assistance from deterministic trust and state.

- Scouts onboard once and connect contacts with consent. OneAway does not treat an address-book entry as permission to spam someone.
- A Scout's contacts stay private to that Scout and are never shown to the requester.
- AI helps turn a rough request into a specific, time-boxed quest with a success criterion, location, duration, and reward.
- AI ranks a bounded shortlist of first-degree Scouts using declared relationship/context evidence rather than inventing connections.
- OpenRouter ranks Helper candidates from the Scout's own contacts, while the human Scout remains the person who vouches and forwards the link when a human answer is used.
- Grok can add public context about a candidate, but it is not the source of the private contact graph.
- Scout and Helper links are signed, expiring, role-specific, and zero-install.
- A deterministic quest state machine controls created, scouting, vouched, accepted, checked in, and completed, plus cancellation and expiry. Acceptance is atomic so two Helpers cannot claim the same active route.
- When demo stand-in mode is enabled, an AI stand-in can answer the Scout vouch or Helper acceptance only inside the disclosed time window. The event log records the actor and the UI labels the answer AI stand-in.
- QR/PIN check-in validates that both people are completing the same active route. Both humans still confirm that the favor happened; the PIN is not presented as proof of quality or fraud prevention.
- Rewards use explicit currency, integer cents, and a visible split. The hackathon money path is Stripe in test mode with a Stripe test card; no real money moves.

Implementation details to verify before pasting:

- Frontend/framework: `[[FILL/VERIFY: final frontend stack]]`
- Backend/service: `[[FILL/VERIFY: final backend stack]]`
- Database/realtime: `[[FILL/VERIFY: final persistence/realtime stack]]`
- AI provider/model/version: `[[FILL/VERIFY: exact OpenRouter models, Grok model or endpoint, and any other AI tools]]`
- Messaging/share mechanism: `[[FILL/VERIFY: share sheet, SMS, email, or other final mechanism]]`
- Payment implementation: `[[FILL/VERIFY: exact Stripe test-mode integration path; test card, no real money]]`

## Challenges we ran into

The core product challenge was designing for trust without creating friction. A Scout should not need repeated setup, a Helper should not need an install, and neither should be asked to expose their whole network to the requester. At the same time, OneAway has to preserve provenance: who asked, who vouched, whether a vouch or acceptance was human or an AI stand-in, who accepted, and what outcome both people confirmed.

The engineering challenge was making a multi-party, real-world flow deterministic. AI can suggest a route or play a clearly labeled demo stand-in, but expiry, token redemption, first acceptance, invalid state transitions, PIN attempts, cancellation, and reward allocation cannot be probabilistic.

Real build evidence to insert before submission:

- A real bug or failure we hit: `[[FILL: one specific failure and how we fixed or worked around it]]`
- A real design tradeoff: `[[FILL: one specific tradeoff and why we chose it]]`
- A real test that changed the product: `[[FILL: observation and resulting change]]`

## Accomplishments that we're proud of

Use only accomplishments verified before submission:

- `[[FILL: first true end-to-end accomplishment — e.g. “The Rayan → Rythm Panchal → Runbo Li route reached completion, with the exact human and AI stand-in steps labeled.”]]`
- `[[FILL: first completed real-world favor or introduction and its concrete outcome]]`
- `[[FILL: exact demo metric — minutes/seconds, route length, number of devices]]`
- `[[FILL: design or reliability accomplishment observed in testing]]`

Even without inflated metrics, the accomplishment we are aiming to prove is simple: one person typed a real ask, the route went through someone they already knew, the responsive steps were honestly labeled as human or AI stand-in, the favor reached completion, and the receipt made the human path visible.

## What we learned

Insert only lessons supported by real tests:

- `[[FILL: what happened when Rythm Panchal received or was represented on the Scout step]]`
- `[[FILL: what confused or reassured Runbo Li on the Helper step]]`
- `[[FILL: whether the reward, specificity, time limit, or personal vouch mattered most in the test]]`
- `[[FILL: whether labeling an AI stand-in increased or reduced trust in the demo]]`
- `[[FILL: what we would change after watching someone use it]]`

Our design hypothesis is that people respond better to a specific, time-boxed favor from someone they trust than to a cold networking request. The submission should only claim this as validated if the real test evidence supports it.

## What's next for OneAway

OneAway is designed to continue after the hackathon:

- Broader permissioned contact import and richer user-controlled relationship context.
- Safer expansion and rerouting when a Scout declines or cannot find a fit.
- Payment-provider compliance review before any real disbursement, including connected accounts, fees, refunds, disputes, and regulation.
- Better abuse controls: rate limits, report/block flows, provenance audits, and anti-spam constraints.
- Clearer participant controls for when an AI stand-in is allowed, when it is forbidden, and how it is disclosed.
- Outcome history that improves future Scout ranking without turning people into a universal credit score.
- Focused pilots where small trusted networks already exist: builders, creator communities, campuses, events, and local neighborhoods.

The Monday-morning vision is not another place to browse profiles. It is a way to ask for a small piece of human help and actually reach the person who can provide it.

## Built with

Replace this list with the final verified stack. Keep names lowercase or exactly as Devpost autocomplete formats them.

- `[[FILL/VERIFY: language]]`
- `[[FILL/VERIFY: frontend framework]]`
- `[[FILL/VERIFY: backend framework]]`
- `[[FILL/VERIFY: database/realtime provider]]`
- `[[FILL/VERIFY: OpenRouter exact models]]`
- `[[FILL/VERIFY: Grok/xAI exact model or API]]`
- `[[FILL/VERIFY: authentication/share/messaging provider, if any]]`
- `[[FILL/VERIFY: Stripe test mode]]`
- `[[FILL/VERIFY: design/prototyping tools]]`
- `[[FILL/VERIFY: every AI coding or generation tool used, as required by the rules]]`

## Links to add

- Public GitHub repo: `[[FILL: public repo URL]]`
- Horizontal demo video, 2 minutes max: `[[FILL: YouTube/Instagram/LinkedIn/X URL]]`
- Build-in-public index or final post, if useful: `[[FILL: URL]]`
