# OneAway — Devpost

## Still to supply

Skip this block when pasting. Everything below it is the submission text. Add the missing lines only here, then paste the sections that follow into Devpost.

- [[FILL: public GitHub repository URL]]
- [[FILL: horizontal video URL, at most 2 minutes, on YouTube, Instagram, LinkedIn, or X]]
- [[FILL: AI coding and generation tools used this weekend, added to Built with]]
- [[FILL: build-in-public post URL, only if that prize entry is being submitted]]

## Inspiration

Rayan arrived at HackAI Toronto without a team. Jimmy did too. We met while looking for teammates and kept coming back to the same problem: the hard part is reaching the one person who can test a prototype, make an introduction, or give five honest minutes.

The people we already know can open that door. Most tools stop at a profile or a search box. OneAway is the small, time-boxed favor that travels through someone you know and ends when the favor is done.

## What it does

A requester types or speaks one ask and presses one action. The screen becomes a field of faces and settles on a two-hop route: requester, Scout, Helper.

In our demo the route is Rayan, then Adarsh, a software engineer at Magic Hour whom Rayan knows, then Runbo Li, CEO of Magic Hour, whom Rayan also knows. Both agreed to be the demo. A live room cannot wait on a cold introduction.

The requester never sees the Scout's contact book. On the deployed app, Helpers come only from friends who confirmed the friendship and turned routing on, minus anyone on the do-not-contact list. The ranker can score only people already in that pool. A name it invents is dropped. If nobody fits, the quest stops on "Nobody one away yet." and no invite goes out.

The Scout opens a link, picks one person, writes one line, and sends it. The Helper needs no account and no app. The page shows who sent it, the ask, and the reward share. Yes, a PIN or QR at the meetup, and both people confirm. The receipt shows the path and the split.

The demo reward is $20 CAD in Stripe test mode: $16 to the Helper and $4 to the Scout. A test card is used. No real money moves. If Stripe does not return transfer ids, the receipt shows the confirmed payment and the recorded split.

Quest states are created, scouting, vouched, accepted, checked in, and completed.

## How we built it

Two clients, one deployed API.

The requester app is SwiftUI. Friends and Scouts use the web. Helpers only ever open a signed link. The API is Django and Django REST Framework, served over ASGI so quest updates can stream as Server-Sent Events and resume after a dropped connection. The deployed service is one GCP VM with HTTPS, Next.js, and SQLite: https://34-122-232-9.sslip.io and https://api.34-122-232-9.sslip.io. Sign-in is Supabase. The browser talks only to the web origin.

QuestMaster is the AI layer on that API. It is eight bounded calls, not an open-ended agent. Claude Sonnet 5.5 through OpenRouter ranks, with tools limited to the eligible contacts. Claude Haiku 5.5 writes the short lines. A pick has to cite a real contact field or a quote from a page fetched in that run. Accept, expiry, the PIN, and the ledger are ordinary code. When the model call fails, ranking uses keyword matching and records that fallback. That is the path while the OpenRouter account is out of credits.

The stage picture, the field of faces, runs on a separate TypeScript service on the demo laptop. It plays the same cast. Preset asks replay recorded scores if the model does not answer. The drifting faces are the wait. The person who locks is the ranking result. Grok can add one public line about the Helper and does not block the invite. A server voice proxy exists and is off for the demo. The room hears tones, or silence.

Rewards are integer cents. The Scout's share is 20 percent, rounded down. Stripe is test mode only.

## Challenges we ran into

Trust and a short path fight each other. A Scout should onboard once. A Helper should not install anything. Neither should hand the requester their whole network. The event log still has to say who asked, who vouched, who accepted, and whether a step was a person or an AI stand-in. The demo screens do not stamp that label. We say it out loud, and we say it here.

The phone was the product. Double taps, a tap before the page was ready, and a backgrounded tab each broke a real rehearsal. Accept and check-in are idempotent, and the stream reconnects when the page comes back.

Stripe's sandbox refused connected accounts until Connect was enabled. Until then the split stayed in the ledger. We did not call a ledger row a transfer. Test-mode transfers are the path when the dashboard shows `tr_` ids.

A model call can return empty or time out. The run still finishes, and the log says a fallback was used.

## Accomplishments that we're proud of

The loop the judges can watch is deployed: ask, hold a test-mode reward, Scout vouch, Helper yes on a phone, PIN, both confirmations, receipt.

The face field makes the route readable from across a table: three people, one line, one green when someone says yes. The same route is on the requester screen, the stage view, and the receipt.

Headless rehearsals of the laptop stage service drove the requester, Scout, and Helper with real clicks, including the ask that matches nobody. One of those rehearsals, with a Stripe test key, produced a test PaymentIntent and two test transfers of 1600 and 400 cents.

The iOS app is the requester client we shipped: sign-in, the ask, the card hold, the live quest, the PIN, and the receipt. The wall that carries the design is the web.

## What we learned

A finished run is not an honest demo unless we can say which steps were live and which were fallbacks.

People understand the product when they watch a crowd become one route. A list of tool calls is the second screen, for the judge who asks.

Stripe test mode is easy to overstate. The accurate sentence is the one that matches the receipt.

Specific, time-boxed favors from someone you trust are the product we want to learn from. This weekend's demo is a consenting cast, not a claim about the wider world.

## What's next for OneAway

The Monday system is the one already running: the app, the signed links, the graph rules, and Stripe in test mode.

Next is permissioned contact import, a review before any live payment, clearer control over when an AI stand-in is allowed, and one pilot in a community that already knows itself. Builders, campuses, and events are the shape we mean. We are not claiming users we do not have.

The fee, when we charge one, is taken only on a rewarded quest that completes.

## Built with

- swift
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
- supabase
- openrouter
- pydantic
- stripe
- gsap
- playwright
