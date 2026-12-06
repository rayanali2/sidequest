# OneAway — technical cheat sheet

Say the first sentence. The rest is only if they ask. Cast: Rayan asks, Adarsh (software engineer, Magic Hour) vouches, Runbo Li (CEO, Magic Hour) helps. Both agreed. Neither is in the room.

## Features

| Feature | Say | If they ask |
|---|---|---|
| One ask | You type one favor, or you speak it where the browser has Web Speech. | The mic hides when speech is missing. Typing always works. Four chips sit under the box: CEO, Designer, Video, Pastry chef. |
| CEO route | That chip is Rayan to Adarsh to Runbo Li. | Designer is Rayan to Jimmy Chung to Sammy. Video is Rayan to Adarsh to Nitya. Pastry chef matches nobody. |
| Field of faces | The screen settles on three people and a line through them. | The drifting lines aim at the crowd while the rank runs. They are not scores pointed at specific people. The lock is the result. |
| Two hops | You reach someone through someone you already know. | Scouts are friends who confirmed both sides and turned routing on. Helpers come only from those Scouts' contacts, minus the do-not-contact list. The rule is in `backend/quests/routing.py`, not in the prompt. |
| Private book | The requester sees the route, not the Scout's contacts. | Emails and phone numbers are not sent to the model. The browser stream is names, roles, reasons, and the links that role needs. |
| Ranker | On the deployed API, QuestMaster ranks with tools, then a person still sends the vouch. | Tools: search one Scout's contacts, read one contact, web search if that Scout allowed it, fetch a page that search just returned. People-finder sites are blocked. A pick survives only with a real field or a quote from a page fetched in that run. Budget is 8 tool calls and 45 seconds. |
| Keyword fallback | If a model call fails, ranking uses keyword matching on the eligible contacts. The model is still called first. | The event is `ai_fallback_used`. Keywords overlap the ask with role, company, and notes. The agent laptop's four chips can also replay recorded scores, and those routes stay the same. This is the resilience design. |
| Honest no | An ask nobody fits ends on "Nobody one away yet." and sends nothing. | The match floor is 35 out of 100 (`MATCH_THRESHOLD`). On the laptop, the test PaymentIntent is created only after someone matches, so that ask leaves no charge. On the deployed app, a cash quest authorizes the card before the Scout is contacted and captures when both confirm. |
| Stand-ins | On the laptop demo, the Scout vouch is an AI stand-in, and so is the Helper unless a phone taps. We say so. The screens do not. | Django can answer a timed-out step in demo mode and labels it. A person added in the room is never answered for. Tomorrow's phone segment has no stand-in: Rayan taps Adarsh's page, the judge taps Runbo's. |
| Scout link | Adarsh gets a signed link, picks Runbo, writes one line, and sends. | The link is one quest and one role, and it expires. He can copy it. The server sends email, not SMS. |
| Helper link | Runbo needs no account and no app. | The page shows who vouched, the ask, when and where, and his share. Yes, not now, or do not ask again. A no goes back to the Scout. |
| Check-in | The PIN is the two of them meeting. Both still confirm the favor. | Six digits, checked on the server. A wrong PIN does not check them in. Django also has a QR page. Remote quests can skip the code. The PIN is not an identity proof and not a quality score. |
| Receipt | The receipt is the path, the vouch, and the split. | States in order: created, scouting, vouched, accepted, checked in, completed. Cancelled and expired end it early. |
| Money | Twenty dollars, test card, no real money. Eighty percent to the Helper, twenty to the Scout. | Integer cents. Scout share rounds down, so $20 is $16 and $4. On Django the card is held before anyone is asked, captured when both confirm, then two test transfers if Connect is on. No `tr_` ids means the split stayed in the ledger. Say that. |
| iOS app | The requester's real client: sign in, friends, the ask, the hold, the live quest, the PIN, the receipt. | SwiftUI, signed in with Supabase. The face field is the web on the laptop. Do not say the app looks like that field. |
| Second screen | `/stage/<id>` is the route, large, with the Helper QR. `/loop/<id>` is the trace. | The loop cells light when events land. They are a fixed sequence, not the model picking its next tool. On Django the tool trace is the `agent_step` lines. |
| Sound | Quiet tones mark a lock, a yes, and the split. They are off if the room is easier quiet. | Five cues, generated, no audio files. Nothing plays before the first tap. The spoken voice is a server proxy and it is off. Do not say ElevenLabs spoke in the room. |
| A public line | Grok can add one short public fact under the Helper's name, with the source host. | It runs beside the invite and does not block it. A failed or recorded lookup shows nothing. Do not point at a line that is not on screen. |
| Import | A Scout can bring in contacts and choose whether public lookups are allowed. | Google, a LinkedIn connections CSV, another CSV, or by hand. Friends never see that book. Broader import is Monday work, not a claim that it is finished for everyone. |
| Deadlines | A silent Scout or Helper does not hang the quest forever. | The timeouts worker moves the quest on. After a small number of Scouts and Helpers it expires with a plain no. |

## Decisions, and why

| Decision | Why |
|---|---|
| The state machine is code | Expiry, one acceptance, the PIN, and the ledger must not depend on a model. The model fills a slot the code already opened. |
| The candidate pool is built before the ranker starts | The tools read that pool, not the database, so the model cannot reach a person who was not eligible. |
| Evidence or the pick is dropped | A fluent reason is not a source. Django retries once, then uses the keyword list. |
| Two runtimes | The deployed product is Django, Next.js, and the iOS app on one VM, because phones need HTTPS, accounts, email, and Stripe. The face field is a TypeScript service on the laptop: it has no authentication, so it stays off the public internet. |
| SQLite on the VM, Postgres in local Docker | One small VM does not need a second database service. Docker compose still runs Postgres for local multi-process work. The agent demo uses its own SQLite file. |
| Email on the server, no Twilio | The deploy does not copy Twilio keys. A link can always be copied. The demo QR is that copy. |
| Stripe test mode only | The deploy refuses a secret key that is not `sk_test_`. Real payouts need a compliance review we have not done. |
| Server-Sent Events | A phone can drop. The client resumes with `Last-Event-ID`. |
| Haiku for short text, Sonnet for the rank | The short calls are structured lines. The rank is the judgment, and on Django it also drives the tools. Env: `OPENROUTER_FAST_MODEL`, `OPENROUTER_STRONG_MODEL`. The agent uses `OPENROUTER_STRUCTURE_MODEL`, `OPENROUTER_DRAFT_MODEL`, and `OPENROUTER_RANK_MODEL`. |
| Demo wording is off on the server | `make deploy-labels LABELS=off` hides the test-mode stamps so the room can see the product. The speaker still says test mode. `LABELS=on` puts the stamps back. |
| A failed rank still returns a list | Keyword overlap is the bounded backup when the model call fails, times out, or is missing. Either way the pool was built in code first, so a person outside it cannot appear. |

## Questions

**What does it do?** One ask becomes a finished introduction through someone you know: vouch, yes, PIN, both confirm, receipt.

**Why is this not a contact directory?** The requester never sees the book. They see one route, drawn from friends who opted in.

**Where is the AI?** Sonnet ranks. Haiku writes short lines. Grok can add one public fact. A failed rank call has a keyword backup on the same eligible contacts. Accept, PIN, expiry, and money are code.

**Did a model actually choose Runbo?** The ranking agent is called first, and it can only score people already in the graph. A name it invents is dropped. The pastry-chef chip is the proof it can refuse.

**What if the model is wrong?** It cannot add a person. Under 35 it sends nothing. A person can decline. A person standing in this room is never answered for by a stand-in.

**Is the vouch real?** In the phone segment, the person at the laptop types it on Adarsh's page. On the face-field laptop, the vouch is drafted and we call it an AI stand-in.

**Is the money real?** No. Stripe test mode. Say "transfers" only when the receipt shows `tr_` ids. Otherwise: payment confirmed, split recorded, no transfers this run.

**Can I try it?** You already can. The phone in your hand is the Helper. No install.

**What happens Monday?** The deployed app, the iOS client, the graph rules, and the test payments are the skeleton. Next is consenting contact import, a live-payments review, and one community pilot. No users claimed.

**What is the business?** A fee only when a rewarded quest completes. Then back to the receipt.

**Why should this keep going?** It is a running system on a public URL, not a slide. https://34-122-232-9.sslip.io

**Did you build the team with it?** No. We met while looking for teammates. The product is the thing we built after that.
