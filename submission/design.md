# Design

## Intent

OneAway has one idea: the person you need is one introduction away. The design shows that and little else.

- **The network is faces, not a list.** You type one line and the screen becomes a crowd, out of focus. The agent's choices come into focus: the Scout, then the Helper, with a line drawn between them. People you already know are in that crowd from the start.
- **One line per moment.** Each screen says one thing in large serif type: a name, "Asking Runbo.", "Runbo said yes." The agent's working is shown as marks and bars, not paragraphs.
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
- **Fewer words.** Header links became icons. Each reveal shows a name and one reason. The agent's ranking is names and bars; its tool use is a row of marks.
- **States.** Loading is one breathing ring where the first face will be. A closed, cancelled or broken link says so in one line and what to do next. A wrong PIN shakes the box and says to ask again.

## How it was checked

- Every screen at 1280 and at 390 (phone emulation), the stage view at 1920x1080, with the real photos and with monograms.
- A full run in each mode: the agent with its AI stand-ins, the bundled fallback with the agent stopped, and human mode on a LAN address (QR, accept on the phone, wrong PIN, right PIN, finish).
- Reduced motion: the run completes with cuts instead of tweens and still holds each name long enough to read.
- Frame rate on the production build across a whole run: 60fps at 1280x800 (2,579 frames, none over 20ms), and 60fps at 390x844 at 3x pixel density with 4x CPU throttling (3,330 frames, one over 20ms), in headless Chrome on a laptop. Not measured on a physical phone.
