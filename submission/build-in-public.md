# OneAway — Build-In-Public drafts for Stanley and human review

Goal: support the main submission with a truthful public build log. These are **drafts only**. Do not publish from this file directly. Route them through Stan's Stanley tool, then have Rayan or Jimmy approve each post before publication.

Deadline truth: the final public post must be live before judging starts at **Sun Dec 6, 5:00pm ET**; the team internal cutoff is before **4:00pm ET**. Devpost is due by 3:00pm ET in the current operating plan, with 5:00pm as the hard deadline.

Rules for every post:

- Publish only after the milestone actually happened.
- Use evidence dates and PR links as internal grounding; public posts do not need every link.
- Never invent metrics, testimonials, endorsements, traction, or human participation.
- AI stand-ins are labeled as AI stand-ins.
- Stripe language stays exact: test mode, test card/payment method, no real money; PaymentIntent confirmed; test Transfers made (Connect enabled in the sandbox); if Stripe errors, split recorded only.
- Redact private contacts, tokens, messages, emails, phone numbers, and unconsented faces.
- Asset placeholders are intentional. Never substitute stock images, fake metrics, or rehearsed footage presented as spontaneous.

## Chronological index

| Published? | Platform/URL | Milestone | Evidence date (ET) | Asset/notes |
|---|---|---|---|---|
| [ ] | `[[FILL]]` | Arrived solo / team formed | Dec 5, 12:36am–1:29am; commits `ed3bcd2`, `4c56e27`, `2ebf554` | `[[FILL]]` |
| [ ] | `[[FILL]]` | First one-action agent loop | Dec 5, 3:23–3:36am; PRs [#13](https://github.com/rayanali2/sidequest/pull/13), [#15](https://github.com/rayanali2/sidequest/pull/15), [#18](https://github.com/rayanali2/sidequest/pull/18) | `[[FILL]]` |
| [ ] | `[[FILL]]` | Type-or-voice face routing | Dec 5, 3:44am; PR [#19](https://github.com/rayanali2/sidequest/pull/19) | `[[FILL]]` |
| [ ] | `[[FILL]]` | AI failure and fix | Dec 5, 3:48am; PR [#20](https://github.com/rayanali2/sidequest/pull/20) | `[[FILL]]` |
| [ ] | `[[FILL]]` | Visible agent loop | Dec 5, 4:42am; PR [#27](https://github.com/rayanali2/sidequest/pull/27) | `[[FILL]]` |
| [ ] | `[[FILL]]` | Django full-stack path and gaps | Dec 5, 3:53–5:02am; PRs [#21](https://github.com/rayanali2/sidequest/pull/21), [#22](https://github.com/rayanali2/sidequest/pull/22), [#28](https://github.com/rayanali2/sidequest/pull/28), [#29](https://github.com/rayanali2/sidequest/pull/29); Stripe backend work landed in #37 and #38 (PR [#34](https://github.com/rayanali2/sidequest/pull/34) closed as superseded) | `[[FILL]]` |
| [ ] | `[[FILL]]` | Human/mobile/Stripe reality pass | Dec 5, 5:07–5:57am; PRs [#30](https://github.com/rayanali2/sidequest/pull/30), [#31](https://github.com/rayanali2/sidequest/pull/31), [#33](https://github.com/rayanali2/sidequest/pull/33) | `[[FILL]]` |
| [ ] | `[[FILL]]` | Design passes | Dec 5, 6:17–7:04am; PRs [#32](https://github.com/rayanali2/sidequest/pull/32), [#35](https://github.com/rayanali2/sidequest/pull/35) | `[[FILL]]` |
| [ ] | `[[FILL]]` | Demo day final chapter | `[[FILL: final submission time]]` | `[[FILL: final video/repo/Devpost links]]` |

## Post 1 — Arrived solo / team formed

**Internal evidence:** workspace initialized Dec 5 at 12:36am ET (`ed3bcd2`); submission package added 1:18am (`4c56e27`); coordination notes mirrored 1:29am (`2ebf554`). No PR number for these initial commits.
**Asset needed:** `[ASSET: horizontal photo or 5–10s clip of Rayan and Jimmy at Stan HQ, with consent]`
**Human review:** confirm the story wording and that the photo may be public.

Draft:

> I came to HackAI Toronto solo. The friends I expected to build with already had teams.
>
> Then I met Jimmy, who had arrived solo too.
>
> We started talking about the strange fact that the hardest part of building is often not the software. It is reaching the one person who can test it, explain it, open a door, or give five honest minutes.
>
> We came looking for teammates. We realized the people we know can unlock the people and opportunities we need.
>
> So we are building OneAway this weekend: one real-world ask, routed through someone you already know, completed by someone they know.
>
> We will post what actually works and what breaks. #HackAI #BuildInPublic

## Post 2 — First one-action agent loop

**Internal evidence:** human demo mode, SSE reconnect and end-to-end test in PR [#13](https://github.com/rayanali2/sidequest/pull/13) at 3:23am; guarded ranking agent and one-button run in PR [#15](https://github.com/rayanali2/sidequest/pull/15) at 3:25am; Stripe test-mode PaymentIntent + 80/20 split with simulated fallback in PR [#18](https://github.com/rayanali2/sidequest/pull/18) at 3:36am.
**Asset needed:** `[ASSET: early terminal/event-stream clip or screenshot of the first completed run; redact data]`
**Human review:** confirm whether “first” is fair in public wording; it means first in this repo, not first ever anywhere.

Draft:

> First working OneAway loop: one ask in, a Scout ranked, a Helper found, a signed invite written, and a receipt at the end.
>
> The important part was not “AI can write a message.” It was the shape of the system:
>
> • AI helps structure and rank.
> • deterministic code owns state, expiry, acceptance and completion.
> • the reward math is explicit and boring.
>
> Even at this point we were keeping the honest fallback path: if a model or provider failed, the demo could use a recorded answer, but the event log had to say so.
>
> Next problem: make the route understandable to a room without reading a terminal.

## Post 3 — Type-or-voice entry and face routing

**Internal evidence:** PR [#19](https://github.com/rayanali2/sidequest/pull/19), merged at 3:44am: type or speak the ask; browser Web Speech hidden where unsupported; a perspective field of faces driven by real SSE ranking events; 60fps laptop measurement in headless Chrome.
**Asset needed:** `[ASSET: short screen recording of typed/spoken ask becoming the field of faces]`
**Human review:** confirm voice capture consent if anyone's voice is audible.

Draft:

> The interface clicked when we stopped adding controls.
>
> OneAway now starts with one large input: type the ask, or say it where the browser supports speech. Then the screen becomes a field of faces.
>
> The important constraint: the faces are not a fake loading animation. Candidates light up, fall away, and lock in as real events arrive from the agent. The route travels from the requester through the Scout to the Helper.
>
> We are trying to make trust visible without turning the product into a spreadsheet.

## Post 4 — Honest AI failure: empty result and timeout

**Internal evidence:** PR [#20](https://github.com/rayanali2/sidequest/pull/20), merged at 3:48am. The PR records a live smoke run that completed while using recordings because `fallback stage=draft reason=OpenRouter returned an empty result` and `fallback stage=discover reason=grok timed out after 6000ms`; Grok discovery had taken 36s to 2 minutes in testing.
**Asset needed:** `[ASSET: screenshot of the fallback log lines with keys redacted, or a simple text graphic]`
**Human review:** confirm how much provider detail is appropriate to publish.

Draft:

> Honest build-in-public update: our “successful” live AI run was partly lying to us.
>
> The quest completed, but the log showed two model stages had silently fallen back to recordings:
>
> • OpenRouter returned an empty result for the draft step.
> • Grok timed out during discovery.
>
> The product still finished because the fallback design worked, but that was not good enough for a demo about trust. We split drafting onto the faster model, logged the provider's real error, lowered Grok's reasoning effort, gave Grok its own time budget, and moved that lookup beside the visible run instead of blocking it.
>
> Lesson: “it completed” is not evidence. You need to know which parts were live.

## Post 5 — The agent loop becomes visible

**Internal evidence:** PR [#27](https://github.com/rayanali2/sidequest/pull/27), merged at 4:42am: visible ranking, tool marks, agent voice, `/loop/<questId>`, metrics with p50/p95/mean latency and live/recorded counts.
**Asset needed:** `[ASSET: /loop screenshot or second-screen photo during a live run]`
**Human review:** choose whether to mention ElevenLabs if no key is active in the public demo.

Draft:

> We did not want the main screen to become a wall of AI telemetry. But hiding the agent completely felt worse.
>
> So OneAway now has two surfaces:
>
> • the main screen: one ask, faces, the trusted route, the outcome.
> • the second screen: `/loop/<quest id>`, a plan → act → observe view with the real tool, timing, and whether the answer was live or recorded.
>
> The agent can speak one short line per hop. Judges or technically curious people can inspect the wiring; everyone else can just watch the human route happen.
>
> AI-native does not have to mean chat-first. It can mean the model's judgment is visible and bounded.

## Post 6 — Django full-stack path, and the gaps are part of the story

**Internal evidence:** Django wiring in PR [#21](https://github.com/rayanali2/sidequest/pull/21) at 3:53am; Scout and Helper pages in PR [#22](https://github.com/rayanali2/sidequest/pull/22) at 3:59am; full browser quest in PR [#28](https://github.com/rayanali2/sidequest/pull/28) at 4:48am; stand-ins, takeover and `/c/<code>` in PR [#29](https://github.com/rayanali2/sidequest/pull/29) at 5:02am. `submission/backend-gaps.md` documents remaining gaps. Jimmy's Django Stripe work landed in #37 and #38; PR [#34](https://github.com/rayanali2/sidequest/pull/34) was closed as superseded.
**Asset needed:** `[ASSET: three-device or three-browser screenshot: requester, Scout, Helper]`
**Human review:** Jimmy must approve wording about backend status and the Stripe work (#37, #38; PR [#34](https://github.com/rayanali2/sidequest/pull/34) closed as superseded).

Draft:

> The full-stack version is real now: the web can run against Django, a Scout gets a zero-install `/s/<token>` page, a Helper gets `/h/<token>`, QR check-in has `/c/<code>`, and a browser-driven quest can reach both confirmations and the receipt.
>
> The less glamorous truth: the backend gaps document is still real. Some decline/replacement branches cannot rewind the run screen; some Helper naming data is limited before acceptance; auth in rehearsal used dev fixtures; Stripe backend payment/transfer work is still under review.
>
> We are keeping those gaps visible instead of wrapping the demo in vapor. The stable stage path is still the smaller agent service unless the full backend path is rehearsed.

## Post 7 — Real humans, real phones, real failure modes

**Internal evidence:** real contacts/photos replaced invented ones in PR [#30](https://github.com/rayanali2/sidequest/pull/30) at 5:07am; human-driven runs, mobile reliability and `npm run smoke` in PR [#31](https://github.com/rayanali2/sidequest/pull/31) at 5:46am; Stripe/keep-awake/pacing hardening in PR [#33](https://github.com/rayanali2/sidequest/pull/33) at 5:57am. Team memory says a Mac sleeping mid-run was a real rehearsal setback; confirm exact wording before publishing because the git artifacts do not isolate that incident.
**Asset needed:** `[ASSET: photo of the multi-device test setup or smoke-test output]`
**Human review:** confirm the Mac-sleeping anecdote with Rayan/Jimmy before publication; confirm whether to name Stripe Connect publicly.

Draft:

> The demo risks stopped being elegant AI problems and became very physical.
>
> A Mac sleeping mid-run can kill the room's confidence. A phone locking while the Helper waits for a PIN can do the same. Double taps, dead taps before hydration, backgrounded tabs, slow 3G, venue Wi-Fi client isolation — this is the real demo surface.
>
> So we built the rehearsal around it: `npm run smoke` boots the stack and drives three browser contexts with real clicks/taps. The human-mode runs passed in about half a minute. We fixed idempotent accepts, check-ins, hydration guards, reconnects, tap targets and pacing.
>
> Stripe taught the same lesson in a different way. The test PaymentIntent confirmed, and the first runs could not make Transfers because Connect was not enabled on the sandbox, so the split was only a ledger record. Once Connect was on, the $16/$4 split went out as two test-mode Transfers. Test mode, no real money. The honest receipt is more valuable than a pretend payout.

## Post 8 — Design passes: make the route feel inevitable

**Internal evidence:** first design system pass in PR [#32](https://github.com/rayanali2/sidequest/pull/32) at 6:17am; second live-run critique pass in PR [#35](https://github.com/rayanali2/sidequest/pull/35) at 7:04am. Design evidence is in `submission/design.md`: Newsreader + Instrument Sans, one portrait treatment, real photos, larger stage/loop type, 150-person laptop crowd, before/after screenshots, 60fps headless-Chrome measurements.
**Asset needed:** `[ASSET: before/after pair from submission/design.md or a clean screen recording; confirm photo consent before public use]`
**Human review:** real people's photos require explicit consent before public publication.

Draft:

> The design goal was not “make it pretty.” It was to make one idea impossible to miss: the person you need is one introduction away.
>
> So the network is faces, not a table. One line per moment. One route across the requester screen, stage view, receipt and phone pages. One signal colour. Photos and monograms share one treatment so real people and placeholders do not look like different products.
>
> The second pass was humbling: tiny tool timings, repeated names, a thin templated crowd, an unreadable loop view. We cut or enlarged almost everything.
>
> Good demo design is not decoration. It is how the room understands what the system just did.

## Post 9 — Demo day final chapter

**Internal evidence:** fill only after final video/repo/Devpost links exist. Must be published before judging starts at 5:00pm ET; aim before the internal 4:00pm cutoff.
**Asset needed:** `[ASSET: final horizontal video thumbnail or completion photo, with consent]`
**Human review:** Rayan and Jimmy both approve final claims, links, participant wording, Stripe wording, and stand-in breakdown.

Draft:

> We arrived at HackAI looking for teammates. We built a way to reach the right person when we need them.
>
> OneAway turns one concrete typed-or-spoken ask into a trusted two-hop route: someone you know helps route it, someone they know can help, the favor is checked in, and the receipt shows the human path.
>
> What worked: `[[FILL: verified result, exact devices/time, human vs AI stand-in breakdown]]`.
>
> What is still rough: `[[FILL: honest limitation — e.g. real iPhone validation, backend gaps, Django not yet verified with Connect, live model latency]]`.
>
> What we want to test next: `[[FILL: next pilot]]`.
>
> Video: `[[FILL: URL]]`
> Repo: `[[FILL: URL]]`
> Devpost: `[[FILL: URL]]`
> Earlier chapters: `[[FILL: thread/index URL]]`
>
> Building something yourself should not mean building it alone. OneAway — you're closer than you think. #HackAI #BuildInPublic

## Stanley handoff checklist

Before asking Stanley to adapt or publish any post:

- [ ] Pick the actual platform(s) and account(s).
- [ ] Confirm whether Stanley should shorten these into X posts, LinkedIn posts, or a thread.
- [ ] Attach only consented/redacted assets.
- [ ] Confirm the post-specific evidence line and remove internal evidence notes.
- [ ] Confirm exact publication time and add the URL back to the chronological index only after publication.
- [ ] Do not let Stanley publish automatically without Rayan/Jimmy approval.

## Approval checklist for every post

- [ ] The milestone actually happened.
- [ ] Every face/name/private detail in the asset is consented or redacted.
- [ ] No invented metrics, testimonials, endorsements, or traction.
- [ ] Reenactments are labeled as reenactments.
- [ ] AI stand-ins are labeled AI stand-ins.
- [ ] Stripe test-mode language is exact and does not overclaim Transfers.
- [ ] No confidential tokens, contact lists, private messages, or code secrets are visible.
- [ ] Post URL is added to the chronological index only after publication.
