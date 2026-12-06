# Design

## Intent

OneAway has one idea: the person you need is one introduction away. The design shows that and little else.

- **The network is faces, not a list.** You type one line and the screen becomes a crowd, out of focus. The agent's choices come into focus: the Scout, then the Helper, with a line drawn between them. People you already know are in that crowd from the start.
- **One line per moment.** Each screen says one thing in large serif type: a name, "Asking Sofia.", "Sofia said yes." The agent's working is shown as marks and bars, not paragraphs.
- **One route, everywhere.** The same three faces joined by a line appear on the run, the projector view, the receipt, and the pages the Scout and Helper open on their phones.
- **One signal colour.** Green means found, yes, paid. Nothing else is green.
- **Photos that belong.** Every face, photo or monogram, gets one crop, grade and grain, so a night-time phone shot and a studio headshot read as one set.
- **Motion that explains.** The ask travels from the input to the top; faces lock in; lines draw. Two curves and four durations cover every transition.

## The system

Tokens, type, motion samples, the face treatment and the parts are on one page at `/design` ([screenshot](../web/screenshots/design-1280.png)).

## Before and after

| | Before | After |
|---|---|---|
| Entry | ![](design/before-requester-1280.png) | ![](../web/screenshots/requester-1280.png) |
| Helper found | ![](design/before-reveal-helper-1280.png) | ![](../web/screenshots/reveal-helper-1280.png) |
| Finished run | ![](design/before-complete-1280.png) | ![](../web/screenshots/complete-1280.png) |
| Receipt | ![](design/before-receipt-1280.png) | ![](../web/screenshots/receipt-1280.png) |
| Stage view | ![](design/before-stage-1280.png) | ![](../web/screenshots/stage-1280.png) |
| Helper's phone | ![](design/before-helper-390.png) | ![](../web/screenshots/helper-390.png) |

More of the current screens are in [`web/screenshots/`](../web/screenshots): the search, the Scout reveal, the invite with its QR, the phone layouts, the stage view at 1920x1080, the agent loop, and the Scout and Helper link pages (`links-*.png`).

## What changed

- **Type.** System Helvetica with tight tracking and small uppercase labels became two voices on one scale: Newsreader for people and moments, Instrument Sans for the interface. Both are self-hosted.
- **Faces.** One canvas treatment for photos and monograms (`web/lib/people.ts`). Photos are picked up from `web/public/people/` by file name. The treatment was first tuned on three generated, non-human placeholder images, which were then removed; the real photos went through unchanged.
- **Continuity.** The typed ask moves to the top of the run instead of fading out and back in. Page changes cross-fade. The Helper and Scout pages, the receipt and the stage view were restyled from the same tokens, so they read as the same product as the run.
- **Fewer words.** Header links became icons. Each reveal shows a name and one reason. The agent's ranking is names and bars; its tool use is a row of icon marks.
- **States.** Loading is one breathing ring where the first face will be. A closed, cancelled or broken link says so in one line and what to do next. A wrong PIN shakes the box and says to ask again.

## Second pass: from a live run

Every screen was captured from a live run (the agent with its OpenRouter models, simulated mode) at 1280 and 390, the stage at 1920x1080, and `/loop/<quest id>`, then critiqued against the bar "visuals first, no small text scattered around". What it found, in order of weight, and what changed:

| Finding | Change |
|---|---|
| The line under a name said the name again ("Sofia Reyes is a CEO of Northwind Labs and personally known to Emma.") and carried the model's "so ..." afterthought. | `tidyReason` (`web/lib/agent-stream.ts`) drops the repeated subject, the leading article and the afterthought: "CEO of Northwind Labs and personally known to Emma." The words are still the agent's. |
| A row of 11px timings and tool names ("1.7s", "email", "rec") under the tool marks, and a 14px closing sentence under the split, repeated what the faces and the loop view already show. | The marks are icons only (the time and tool are in each mark's title and on the loop view). The closing sentence is spoken and read by screen readers, not printed. |
| The crowd was thin and every stranger wore the same silhouette, so it read as a template. | 150 people on a laptop (64 on a phone) instead of 96 (46), and seven hair shapes in 30 variants (long, bun, cap, curls, hood, short, bald). Photographed people still sit in it, out of focus. |
| `/loop` at 1920x1080 was 13px type in six columns with the bottom third empty. | Four columns that fill the screen; type scales with width and height (the smallest word is about 17px at 1080p, labels 36px); the title and totals are larger. |
| The stage view called the requester "You" and its faces were small for a room. | The requester's name, faces up to 17rem, larger names, amounts and step labels. |
| On a Django run, the stand-in's quoted yes was printed over the PIN caption and the QR, and the Scout-link QR sat on top of the Scout's portrait while the field named them. | While the PIN is up the quote moves into the gap under the names (a phone too); the Scout-link panel waits out the naming beat and has a dark pool behind it. |
| The receipt was a narrow column of equal rows; on a phone the action floated mid-screen. | Names in the serif, the total the loudest line, faces larger on a laptop. On phones the Helper, Scout and receipt pages fill the screen and rest their one action at the bottom, under the thumb. |

| | Before | After |
|---|---|---|
| Helper found | ![](design/pass2-before-reveal-helper-1280.png) | ![](../web/screenshots/reveal-helper-1280.png) |
| Finished run | ![](design/pass2-before-complete-1280.png) | ![](../web/screenshots/complete-1280.png) |
| Receipt | ![](design/pass2-before-receipt-1280.png) | ![](../web/screenshots/receipt-1280.png) |
| Stage, 1920x1080 | ![](design/pass2-before-stage-1920.png) | ![](../web/screenshots/stage-1920.png) |
| Agent loop, 1920x1080 | ![](design/pass2-before-loop-1920.png) | ![](../web/screenshots/loop-1920.png) |
| Helper's phone | ![](design/pass2-before-helper-390.png) | ![](../web/screenshots/helper-390.png) |

Every file in `web/screenshots/` was re-captured from live runs for this pass: the agent stack for the run, stage, loop, receipt and Helper screens, and the Django backend (human-driven and with AI stand-ins) for `django-*.png` and `links-*.png`. The agent-stack files were re-shot again in the third pass below. The runner-up names that older screenshots showed no longer appear anywhere: the ranking now lists only people in the data (Jack, Jay, Nitya).

## Third pass: nothing small, nothing scattered (2026-12-05)

The agent demo screens now carry no AI mark, no "simulated" label and no test-money line (#72); `npm run smoke` fails if the receipt, the requester screen or the stage view say otherwise. What was added instead is meant to be seen or heard, not read:

- **A yes you can see.** On the Helper's phone, a yes floods the screen in the one signal green and buzzes where the phone allows; with reduced motion it is a still colour. ([`helper-yes-390`](../web/screenshots/helper-yes-390.png))
- **Sound, quiet.** Five tones (tick while it searches, lock, resolve, yes, split), made in the browser with no files. They are on by default, the agent's voice is off by default, and one icon cycles tones, voice and off.
- **The found fact.** When a live lookup finds something about the Helper, one line of at most 90 characters and the host it came from sit under "Asking Sofia." Nothing shows for a recorded answer, or when there is no real source. ([`found-1280`](../web/screenshots/found-1280.png))
- **The stage QR.** The room-sized view shows the Helper QR while the Helper has not answered, so the room can scan from the projector. ([`stage-qr-1920`](../web/screenshots/stage-qr-1920.png))
- **Any ask.** Four preset chips under the input; each route is its own set of faces ([Designer](../web/screenshots/reveal-helper-designer-1280.png), [Video](../web/screenshots/reveal-helper-video-1280.png)). An ask nobody fits ends on one line and no invite ([`no-match-1280`](../web/screenshots/no-match-1280.png)).

Every file named in the screenshot list in `test-evidence.md` was re-shot from headless Chrome (audio muted) on the agent stack and read against the same bar: one line per moment, faces first, no small text. The scan for AI, simulated, test-mode and Stripe text found none on any demo screen. The one exception to expect is the found fact itself, which is the Helper's own public description and can say "AI" when their company does.

## How it was checked

- Every screen at 1280 and at 390 (phone emulation), the stage view at 1920x1080, with the real photos and with monograms.
- A full run in each mode: the agent with its AI stand-ins, the bundled fallback with the agent stopped, and human mode on a LAN address (QR, accept on the phone, wrong PIN, right PIN, finish).
- Reduced motion: the run completes with cuts instead of tweens and still holds each name long enough to read.
- Frame rate on the production build across a whole run: 60fps at 1280x800 (2,579 frames, none over 20ms), and 60fps at 390x844 at 3x pixel density with 4x CPU throttling (3,330 frames, one over 20ms), in headless Chrome on a laptop. Not measured on a physical phone.

## Pass 3: strangers, a chord per route, the receipt, the still field

- **Strangers are people out of focus.** No two unnamed faces share an outline: each seed turns the head (front, three-quarter, profile, away), rolls it, frames it off-centre, sets shoulders of two widths on a slope and picks one of ten kinds of hair. The further a stranger stands, the less of them is left but a light mass and a dark one. Photos and monograms are untouched. Screenshots: `requester-*`, `search-*`.
- **Every route has its own chord.** A person's note comes from `hash(name)` on C major pentatonic (`web/lib/chord.ts`); `lock`, `yes` and `split` play the people in the route, each panned toward their face.
- **The receipt leads with the time** ("28 seconds." over "One hop away."), with the two hop times on the route line. Screenshots: `receipt-*`.
- **Link pages sit in the field.** The green haze is gone; the Helper, Scout, receipt, invite and stage pages show one still, out-of-focus frame of the wall's crowd (`web/components/still-field.tsx`). Screenshots: `helper-*`, `stage-*`.
