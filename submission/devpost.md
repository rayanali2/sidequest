# OneAway — Devpost draft

_Internal note — do not paste this paragraph into Devpost._ Fill every `[[FILL...]]` blank with evidence from a real test before pasting. Delete bracketed verification notes only after confirming them against the final build. Do not replace blanks with invented numbers, quotes, or outcomes.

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

The system structures the request, chooses a small set of first-degree Scouts from the requester's own contacts, and helps a Scout identify someone in their network who can actually help. The Scout personally vouches and forwards a zero-install link. The Helper opens it on their phone, sees who referred them, what is being asked, when and where, and what reward share is offered, then accepts or declines.

For the live in-person flow, the requester and Helper meet, complete the favor, and check in together with an expiring QR/PIN flow. Both sides confirm completion. OneAway then shows the outcome timeline and the reward split — for example, a clearly labeled sandbox reward of $20 CAD can appear as $16 to the Helper and $4 to the Scout.

The point is not a match. The point is a completed human outcome.

Real-test evidence to insert before submission:

- First real end-to-end run: `[[FILL: date/time and duration from created to completed]]`
- Time from Scout nomination to Helper accept: `[[FILL: measured time]]`
- Real favor completed: `[[FILL: exactly what the Helper did]]`
- Most useful real feedback received: `[[FILL: one concrete sentence or paraphrase, with permission]]`
- What was live vs simulated: `[[FILL: precise label — e.g. contacts/messages/check-in live; reward ledger simulated]]`

## How we built it

OneAway separates probabilistic assistance from deterministic trust and state.

- The requester starts with manually added or imported contacts they are authorized to use. OneAway does not treat an address-book entry as permission to spam someone.
- AI helps turn a rough request into a specific, time-boxed quest with a success criterion, location, duration, and reward.
- AI ranks a bounded shortlist of first-degree Scouts using declared relationship/context evidence rather than inventing connections.
- Grok helps identify the best-fit Helper path from network context the Scout chooses to provide, while the human Scout remains the person who vouches and forwards the link.
- Scout and Helper links are signed, expiring, role-specific, and zero-install. They do not expose the requester's contact list.
- A deterministic quest state machine controls creation, scouting, nomination, acceptance, check-in, completion, cancellation, and expiry. Acceptance is atomic so two Helpers cannot claim the same active route.
- QR/PIN check-in validates that both people are completing the same active route. Both humans still confirm that the favor happened; the PIN is not presented as proof of quality or fraud prevention.
- Rewards use explicit currency, integer cents, and a visible split. The hackathon implementation uses a labeled sandbox ledger unless a real payment provider is verified before submission.

Implementation details to verify before pasting:

- Frontend/framework: `[[FILL/VERIFY: final frontend stack]]`
- Backend/service: `[[FILL/VERIFY: final backend stack]]`
- Database/realtime: `[[FILL/VERIFY: final persistence/realtime stack]]`
- AI provider/model/version: `[[FILL/VERIFY: exact Grok model or endpoint and any other AI tools]]`
- Messaging/share mechanism: `[[FILL/VERIFY: share sheet, SMS, or other final mechanism]]`
- Payment implementation: `[[FILL/VERIFY: sandbox ledger or exact payment provider/test mode]]`

## Challenges we ran into

The core product challenge was designing for trust without creating friction. A Scout should not need an account, a Helper should not need an install, and neither should be asked to upload their whole network. At the same time, OneAway has to preserve provenance: who asked, who vouched, who accepted, and what outcome both people confirmed.

The engineering challenge was making a multi-party, real-world flow deterministic. AI can suggest a route, but expiry, token redemption, first acceptance, invalid state transitions, PIN attempts, cancellation, and reward allocation cannot be probabilistic.

Real build evidence to insert before submission:

- A real bug or failure we hit: `[[FILL: one specific failure and how we fixed or worked around it]]`
- A real design tradeoff: `[[FILL: one specific tradeoff and why we chose it]]`
- A real test that changed the product: `[[FILL: observation and resulting change]]`

## Accomplishments that we're proud of

Use only accomplishments verified before submission:

- `[[FILL: first true end-to-end accomplishment — e.g. “A real Scout forwarded a real Helper link and the Helper accepted from their phone without installing anything.”]]`
- `[[FILL: first completed real-world favor and its concrete outcome]]`
- `[[FILL: exact demo metric — minutes/seconds, route length, number of devices]]`
- `[[FILL: design or reliability accomplishment observed in testing]]`

Even without inflated metrics, the accomplishment we are aiming to prove is simple: one person typed a real ask, the route went through someone they already knew, a real Helper completed it, and the receipt made the human path visible.

## What we learned

Insert only lessons supported by real tests:

- `[[FILL: what happened when a real Scout received the ask]]`
- `[[FILL: what confused or reassured a real Helper]]`
- `[[FILL: whether the reward, specificity, time limit, or personal vouch mattered most in the test]]`
- `[[FILL: what we would change after watching someone use it]]`

Our design hypothesis is that people respond better to a specific, time-boxed favor from someone they trust than to a cold networking request. The submission should only claim this as validated if the real test evidence supports it.

## What's next for OneAway

OneAway is designed to continue after the hackathon:

- Permissioned contact import and richer user-controlled relationship context.
- Safer expansion and rerouting when a Scout declines or cannot find a fit.
- Payment-provider compliance review before any real disbursement, including connected accounts, fees, refunds, disputes, and regulation.
- Better abuse controls: rate limits, report/block flows, provenance audits, and anti-spam constraints.
- Outcome history that improves future Scout ranking without turning people into a universal credit score.
- Focused pilots where small trusted networks already exist: builders, creator communities, campuses, events, and local neighborhoods.

The Monday-morning vision is not another place to browse profiles. It is a way to ask for a small piece of human help and actually reach the person who can provide it.

## Built with

Replace this list with the final verified stack. Keep names lowercase or exactly as Devpost autocomplete formats them.

- `[[FILL/VERIFY: language]]`
- `[[FILL/VERIFY: frontend framework]]`
- `[[FILL/VERIFY: backend framework]]`
- `[[FILL/VERIFY: database/realtime provider]]`
- `[[FILL/VERIFY: Grok/xAI exact model or API]]`
- `[[FILL/VERIFY: authentication/share/messaging provider, if any]]`
- `[[FILL/VERIFY: payment sandbox/provider, if any]]`
- `[[FILL/VERIFY: design/prototyping tools]]`
- `[[FILL/VERIFY: every AI coding or generation tool used, as required by the rules]]`

## Links to add

- Public GitHub repo: `[[FILL: public repo URL]]`
- Horizontal demo video, 2 minutes max: `[[FILL: YouTube/Instagram/LinkedIn/X URL]]`
- Build-in-public index or final post, if useful: `[[FILL: URL]]`
