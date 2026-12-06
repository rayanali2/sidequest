## 3. iOS alignment spec (paste to Jimmy's agents as-is)

### 3.1 The one-paragraph brief

The iOS app already has the web's colours and fonts. It does not have the web's composition. Rebuild each screen so it is made of three things only: **faces on a route, one serif line that says the moment, and one action at the thumb.** Remove the grouped lists, section headers, status chips, SF Symbols, spinners and footnotes. Do not add gradients, glows, blur materials, sparkle icons, chat bubbles or cards. The reference for every screen is the web at phone width: `web/screenshots/helper-390.png`, `receipt-390.png`, `stage-390.png`, `complete-390.png`, and the live `/design` page.

### 3.2 Where iOS looks generic or diverges

| # | Finding | Where | What the web does |
| -- | -- | -- | -- |
| 1 | Every screen is a `List` or `Form` with grouped rows and section headers ("Timeline", "Meetup", "Path", "Vouch", "What happened", "Reward"). This is the Settings-app shape. | `HomeView.swift:27`, `QuestView.swift:14`, `ReceiptView.swift:14`, `NewQuestView.swift:25`, `FriendsView.swift:22`, `RescheduleView.swift:26`; headers at `Theme.swift:272-279` | One column, no cards: route, serif line, a hairline detail list, one button (`web/components/invite-card.tsx:63-95`) |
| 2 | The quest screen is an activity log: bullet, title, time, detail. Titles are agent bookkeeping: "Scout picked", "Sent to the Scout", "QuestMaster is looking". | `QuestView.swift:211-237`, `OneAwayKit/Timeline.swift:57-93` | Three faces joined by a line that draws as each hop is reached, under one headline: "Asking Runbo.", "Runbo said yes.", "Checking in." (`web/components/quest-run.tsx:416-426`, `stage-view.tsx:83-94`) |
| 3 | No faces where they matter. `OAFace` is used only in Friends. The receipt path is a text table with a role column. | `FriendsView.swift:144`, `ReceiptView.swift:114-143` | The receipt opens with the lit route (`web/app/receipt/page.tsx:59-66`) |
| 4 | The face treatment is `grayscale(0.85)` and a grey border. No grade, grain, edge or accent ring. | `Theme.swift:304-322` | `web/lib/people.ts:50-58`, `:95-108`; ring at `globals.css:257-267` |
| 5 | Status chips: `StatusPill`, the "AI stand-in" capsule, the "Live" dot label. | `HomeView.swift:144-161`, `QuestView.swift:242-271` | No chips. State is the headline and the lit route. The stand-in mark is one small outlined word (`globals.css:229-243`) |
| 6 | Green is used for things that are not a yes. Every major timeline bullet is accent, so "Quest created" and "Card hold placed" are green. The segmented control's selection is accent. | `QuestView.swift:217`, `Theme.swift:378`, `FriendsView.swift:151` | Accent means found, yes, paid, plus the single primary action |
| 7 | New quest is a form: segmented reward picker, amount and currency, a disclosure group, stepper, toggle, two date pickers, two footers. The placeholder is a 100-character sentence. The tagline is a 15 pt section header. | `NewQuestView.swift:25-122`, `:27`, `:33-36` | One serif line you type on, with an arrow that appears when there is text (`web/components/composer.tsx`, `globals.css:646-659`) |
| 8 | SF Symbols on twelve lines, in the system's style. | `HomeView.swift:31`, `:64`, `:69`, `:72`; `QuestView.swift:24`, `:90`, `:95`, `:97`, `:160`, `:266`, `:267`; `Theme.swift:112` | Nine custom line icons and the brand mark, round stroke of 1.5 to 1.8 px (`web/components/icons.tsx`) |
| 9 | System navigation chrome and a greeting: titles "Quest", "Receipt", "New quest", "Check in", and a large "Hi, Rayan". | `HomeView.swift:61`, `QuestView.swift:83`, `ReceiptView.swift:97`, `NewQuestView.swift:124`, `CheckinView.swift:68` | No page titles. The wordmark top-left, nothing else (`web/components/masthead.tsx`) |
| 10 | Fine print on most screens, 13 pt quiet text under buttons. | `NewQuestView.swift:117`, `:216`; `QuestView.swift:44`, `:200`; `CheckinView.swift:59`; `FriendsView.swift:36`; `SignInView.swift:103` | At most one helper line per screen |
| 11 | Spinners for every wait. | `ContentView.swift:12`, `HomeView.swift:60`, `SignInView.swift:50`, `ReceiptView.swift:96`, `CheckinView.swift:53`, `FriendsView.swift:95`, `NewQuestView.swift:109` | One breathing ring where the first face will be (`globals.css:483-484`, `:498`) |
| 12 | Almost no motion: one press scale. No arrival, no line drawing, no yes moment, no haptics, no sound. One easing constant, no duration scale. | `Theme.swift:27`, `:125-126` (the only animation in `ios/OneAway`) | Two curves and four durations (`web/lib/motion.ts`); the green flood on yes; five sound cues |
| 13 | The PIN is system monospaced 52 pt in bone. The QR sits on pure white with a 20 pt radius. | `CheckinView.swift:36`, `:30` | PIN in Instrument Sans 500, tabular, tracked 0.3 em, in accent (`globals.css:818`). QR on bone `#f4f5ed`, radius 8, padding about 5 (`globals.css:487`) |

What is already right and must not change: the colour values, the bundled fonts, the pill buttons and their press behaviour, the text-field style, the brand glyph and wordmark (`Theme.swift:8-20`, `:90-156`, `:183-194`, `:234-269`).

### 3.3 Tokens: web to SwiftUI

**Colour.** Already identical. Keep `OA.*` as is (`Theme.swift:8-20`).

**Type families.** Display: Newsreader Regular and Italic. Interface: Instrument Sans 400, 500, 600. Never a system font, including for digits (replace `.system(...design: .monospaced)` at `CheckinView.swift:36` and use `.monospacedDigit()` on Instrument Sans).

**Type scale at phone width (390 pt).** Add these as named styles; today the scale stops at 19.

| Web token or class | Size (pt) | Family and weight | Line height | Tracking | Use |
| -- | -- | -- | -- | -- | -- |
| `--text-xs` | 13 | Sans 500 | 1.4 | 0 | The one helper line |
| `--text-sm` | 15 | Sans 500 | 1.25 | -0.012 em | Names under faces, quiet links |
| `--text-base` | 17 | Sans 400 | 1.5 | -0.012 em | Body |
| `--text-lg` | 19 | Sans 400 | 1.35 | -0.012 em | The lede under a headline |
| `--text-xl` | 24 | Serif 400 | 1.15 | -0.01 em | Receipt total, step titles |
| `.vouch`, `.verdict-line` | 19-20 | Serif italic 400 | 1.3 | -0.01 em | A person's own words |
| `.stub-title.ask` | 37 | Serif 400 | 1.02 | -0.024 em | The ask as a headline |
| `.verdict-title` | 39 | Serif 400 | 1.0 | -0.03 em | "Runbo said yes." |
| `.stub-title` | 43 | Serif 400 | 1.02 | -0.024 em | "One hop away.", "Thank you." |
| `.composer textarea` | 43 | Serif 400 | 1.06 | -0.024 em | The line you type the ask on |
| `.focus-name` | 56 | Serif 400 | 0.98 | -0.03 em | A person's name when they are found |
| `.pin-code` | 40 | Sans 500, tabular | 1.0 | 0.3 em | The PIN, in accent |
| `.button` | 16 | Sans 600 | 1.0 | -0.012 em | Buttons |

Body tracking of -0.012 em is missing on iOS today; apply it in `oaChrome()`.

**Space.** 4, 8, 12, 16, 24, 32, 48, 72 pt (`--space-1` to `--space-8`). Page gutter 20. Gap between the blocks of a screen is 24.

**Shape.** Radius 8 (small: the QR), 14 (inputs and rows), capsule (buttons). Control height 52. Minimum tap target 44.

**Motion.** Add to `OA`:

| Web | SwiftUI | Use |
| -- | -- | -- |
| `--ease` cubic-bezier(0.16, 1, 0.3, 1) | `.timingCurve(0.16, 1, 0.3, 1, duration:)` | Anything arriving |
| `--ease-in-out` cubic-bezier(0.76, 0, 0.24, 1) | `.timingCurve(0.76, 0, 0.24, 1, duration:)` | Anything travelling between two places |
| `--dur-1` 160 ms | 0.16 | Press |
| `--dur-2` 320 ms | 0.32 | A control changes state |
| `--dur-3` 640 ms | 0.64 | Something arrives |
| `--dur-4` 1100 ms | 1.1 | A line draws |

Arrival is opacity 0 to 1 with a 12 pt rise over 0.64 s; stagger siblings by 60 ms (`globals.css:325-329`, `:495`). A headline arrives with a 0.14 em rise and a blur that clears, over 1.1 s (`globals.css:491`). With Reduce Motion on, everything is instant and the yes flood is a still colour that lifts.

**The face.** One component, used everywhere a person appears.
- A circle. Sizes: 74 on a route, 44 in a row, 100 on the receipt on a large phone.
- Photo: desaturate fully, then tint toward the palette so shadows are `#0B0D0A`, mid-tones `#7C7B6E`, highlights `#F6F7F0`, keeping 13% of the photo's own colour. Add fine grain at 7.5%. Darken the edge with a radial shade reaching 40% black at the rim. One bone hairline at 18% opacity just inside the rim, at 94% of the diameter.
- No photo: the person's initials in Newsreader at 38% of the diameter (48% for one letter), bone at 94%, on a dark lit ground, with the same grain, edge and hairline.
- Nobody yet, or the person holding the phone: an empty ring, 1.5 pt dashed, `OA.controlEdge`.
- Lit: an accent ring outside the face, offset by 5.5% of the diameter, 1.5 pt wide. It appears by scaling from 0.9 to 1 and fading in over 0.64 s.
- Render the treatment once per person and cache it.

**The route.** Three faces in a row of three equal columns, joined at mid-height by a 1.5 pt line: `OA.rule` underneath, accent on top. The accent line draws left to right over 1.1 s on the in-out curve when the next person is reached. The name sits 12 pt under each face in Sans 500 at 15, muted until reached, then bone. An amount under a name is Sans 600 at 17 in accent, tabular.

Data note: the API gives the app no photo for the Scout or Helper on a quest (`Meetup.Helper` and `Receipt.Named` carry a name only; `Models.swift:101`, `:318`). Use `Me.photoUrl` for the requester, look the Scout up in the friends list by id for a photo, and draw monograms otherwise. Do not block on a backend change.

**The green rule.** Accent is allowed on exactly four things: the one primary button on a screen, a lit ring or route line, a person's name or the headline at the moment they are found or say yes, and money that has been paid. Nothing else. No green bullets, no green chips, no green selected segment, no green "ready" text.

**The yes.** When the Helper accepts, flood the screen with `OA.accent` for 0.8 s (in by 18%, held to 45%, out by 100%), fire one `.success` haptic, then show "Runbo said yes." in accent with all three rings lit (`globals.css:493-494`, `invite-card.tsx:15-24`). Once per quest; never on a relaunch of a quest that was already accepted.

**Copy.** A headline is a short sentence about a person, with a full stop: "Asking Runbo.", "Runbo said yes.", "Checking in.", "One hop away.", "Thank you.", "No problem.", "Nobody one away yet.", "No one answered in time." Use first names. No greetings, no exclamation marks, no product jargon ("QuestMaster", "dispatched", "route"), no ellipses on buttons. A button is two or three words: "Yes, I'll help", "It happened", "Check in". One helper line per screen at most. Test money is said once, beside the amount.

### 3.4 Screen by screen

**Loading, errors, empty (all screens).** Replace every `ProgressView` with one ring, 74 pt, 1.5 pt `OA.controlEdge`, breathing between 35% and 100% opacity and 0.94 and 1 scale over 1.6 s. An error is one serif line and one lede (`OAEmptyState` is close; set the title to 37 pt). Remove the SF Symbols from error rows.

**Sign in** (`SignInView.swift`). Closest to the web already. Keep the wordmark, headline and fields. Set the headline to 43 pt. Remove the sub-line at `:27-29` or keep it as the only lede. Replace the overlay spinner at `:50` with the button's own pending state ("Signing in"). Move the password hint at `:67` into the placeholder.

**Home** (`HomeView.swift`). This becomes the web's first screen, not a list.
- Remove the large title and the toolbar. Wordmark top-left; one quiet account control top-right that opens Friends and Sign out.
- The centre of the screen is the tagline, "You're closer than you think." (Sans 500 at 19, muted, the last three words in accent), over the composer line: Newsreader 43, placeholder at 46% bone, a 1 pt `OA.controlEdge` rule underneath that fills with accent from the left over 1.1 s on focus, and a 52 pt accent circle with an arrow that appears only once there is text. Sit it in the lower half so the thumb reaches it.
- Past quests go below as plain lines: the ask in Newsreader 21, one muted fact under it ("Runbo said yes", "Waiting for Adarsh", "Cancelled"). No chip, no reward label, no disclosure chevron. Hairlines between them.
- Optional and last: a still field of faces behind the composer, your friends' faces among them. Ship without it first.

**New quest** (`NewQuestView.swift`). Delete as a separate form. The composer on Home is the new-quest screen. Send starts the quest with defaults, as the web does. Reward, place and time move to one quiet link under the line, "Add a reward or a time", opening a short sheet built from the same row style as the Helper page's detail list (label left, value right, hairlines; `globals.css:341-354`). Replace the segmented control with three quiet outlined pills. The split is one line beside the amount.

**Quest** (`QuestView.swift`). The biggest change. Top to bottom:
1. The headline for the current state, 39 pt, replacing the nav title, the status pill and the countdown label: "Finding a Scout.", "Asking Runbo.", "Runbo said yes.", "Checking in.", and for endings "No one answered in time.", "Quest cancelled."
2. The route: you, the Scout, the Helper. Empty dashed rings until each is known. The line draws as each hop is reached.
3. One line under it. Before the yes: the ask, in muted Sans 19. After the yes: the Helper's or Scout's words in serif italic 20 with quote marks. A deadline, if any, is a single muted line ("Adarsh has 2 min"), no icon.
4. One action pinned at the bottom, and only the one that applies now: "Send Adarsh their link", "Show check-in code", "It happened", "Receipt". Everything else goes behind a single quiet "More" link (reschedule, cancel).
5. The timeline is removed from this screen. Put the full log behind "More" as "What happened", for anyone who wants it. In it, bullets are `OA.controlEdge`; only the yes row is accent.
6. The stand-in mark is the web's (`web/components/stand-in.tsx`): the word "AI" in Sans 600 at 11 pt, tracked 0.04 em, a 1 pt `OA.controlEdge` capsule, muted ink, with the accessibility label "AI stand-in". One per line it applies to.

**Check in** (`CheckinView.swift`). Remove the navigation bar; one quiet "Close" top-right. Top to bottom: the instruction as a serif line at 24; the QR on bone (`OA.foreground`), radius 8, padding 5, 280 wide; the PIN in Instrument Sans 500 at 40, tabular, tracked 0.3 em, in accent; one helper line that counts down. Remove the "or enter this PIN" label, the "New code" button and the explanation at `:59` (the code already refreshes itself). When the Helper checks in, play the yes flood and return to the quest.

**Receipt** (`ReceiptView.swift`). Match `web/screenshots/receipt-390.png`:
1. The lit route, all three rings on, first names beneath.
2. "One hop away." at 43.
3. The ask as the lede, muted Sans 19.
4. A hairline list: name in Newsreader 19, role in muted Sans beside it, amount right-aligned in Sans 500 at 19, tabular. The total row has "Total reward" in Sans 600 and the amount in Newsreader 24 in accent.
5. The vouch as a serif italic line with a 1 pt left rule, no header.
6. One helper line: how long it took.
7. One outlined button, "Ask again".
Remove the status pill, every section header, the "What happened" timestamps block (move it to the quest's "More" log) and the per-row stand-in sentences (one "AI" mark beside the name is enough).

**Friends** (`FriendsView.swift`). Keep the content. Use the new face component at 44. Remove the section cards: each group is a muted Sans 15 label and plain rows divided by hairlines. "Ready as a Scout" becomes bone, not accent; a friend who is ready can show a lit ring instead. "Confirm" is the one accent button per row; "Ignore" is a quiet link, not a second pill. Remove the footer at `:36`.

**Reschedule** (`RescheduleView.swift`). Same row style as the new-quest details sheet. One serif line at the top ("Move it."), the rows, one accent "Save" at the bottom instead of a toolbar item.

**Card entry** (`CardSheet.swift`). Stripe's sheet is Stripe's; leave it. Set its appearance to match where Stripe allows: background `#0A0B09`, component background `#131511`, primary button `#D5FA9E` with `#131A0C` text and a capsule shape, corner radius 14, and Instrument Sans as the font. On the quest screen, the two hold buttons (`QuestView.swift:179-190`) become one accent button ("Hold $20") and one quiet link ("Use Stripe's test card").

### 3.5 Order of work

1. `Theme.swift`: the type scale, tracking, motion tokens, the face component, the route component, the breathing ring, the yes flood. About 6 h.
2. Quest screen and receipt, which share the route. About 8 h.
3. Home with the composer, and the details sheet that replaces the form. About 6 h.
4. Check in, Friends, Reschedule, Sign in, Stripe appearance. About 5 h.
5. Update the UI tests (3.6) and capture one screenshot per screen at 390 pt wide next to its web counterpart.

### 3.6 Constraints

- **UI tests will break and must be updated in the same PR.** `ios/OneAwayUITests/` finds elements by labels this spec removes: `staticTexts["Timeline"]`, `["Scout picked"]`, `["Sent to the Scout"]`, `["Helper accepted"]`, `["Reward split"]`, `["Path"]`, `["Finding a Scout"]`, `["AI stand-in"]`, `navigationBars["Hi, Pat"]`, `buttons["Cash"]`, `buttons["New quest"]`, `textFields["20"]`, and the split and reward strings. Keep the button words the tests and users rely on where they still exist ("Find my person" may stay as the accessibility label of the arrow, "It happened", "Show check-in code", "Receipt", "Invite a friend", "Enter a card"), keep `accessibilityIdentifier("checkin-pin")` and the "Check-in QR code" label, and give the route and headline stable identifiers for the tests to read.
- No behaviour changes: the same API calls, the same states, the same Stripe flow, the same deep links.
- Dynamic Type still scales every style; VoiceOver reads the headline, then the route as "You, Adarsh, Runbo", then the action.
- Do not edit `web/`. If the web changes a token, change `Theme.swift` to match and say so in the PR.

### 3.7 Done means

- No `List`, `Form`, `Section` header, `ProgressView`, `StatusPill` or `Image(systemName:)` remains in a screen the Requester sees during a quest.
- Accent appears only where the green rule allows; a reviewer can check by searching for `OA.accent`.
- The quest screen at any moment shows at most: one headline, one route, one line, one action.
- Side by side at 390 pt, the iOS receipt and `web/screenshots/receipt-390.png` read as the same screen.
- `make ios-test`, `make ios-ui` and `make ios-ui-signin` pass.
