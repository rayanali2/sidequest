# Try OneAway locally

The whole loop on one Mac, by hand: Emma asks in the **iOS app**, Liam (the Scout) and Sofia (the Helper) answer on the **web**, like they would on their phones. Nothing reaches a real person or service: texts and emails land in a local outbox, Stripe is a local stand-in, the database is a scratch copy with seeded test people, and every AI step uses its rule (no model).

**For the stage, see [Stage: three people on one screen](#stage-three-people-on-one-screen) below.** The agent-stack demo in `submission/demo-runbook.md` is the fallback. For a run with real phones, real texts and the Stripe sandbox, see `submission/real-run.md`.

## Who uses what

| Person | Client | On this Mac |
| -- | -- | -- |
| **Emma**, the Requester | iOS app | the iPhone simulator |
| **Liam Patel**, the Scout (Emma's friend) | web, on his phone | a Chrome **Incognito** window |
| **Sofia Reyes**, the Helper (a CEO in Liam's contacts) | web link, no account, no app | **Safari** (or another browser) |

Each person needs their own browser window because the web remembers who is signed in.

## Once

```sh
make install          # backend (uv) and web (npm) dependencies
```

You need Xcode with the iPhone 17e simulator (`make stage-demo` needs exactly that one, plus the iPhone 17 and iPhone Air; `SIM=` only changes `make ios-run` and the `ios-ui` targets), `uv`, Node 22+, and Python 3.

## Start it

Terminal 1:

```sh
rm -rf web/.next      # only after pulling new web code: the stack reuses an existing web build
make real-stack
```

After about 15 seconds (a minute if it has to build the web), it prints:

```
web      http://192.168.x.x:PORT          ← open this for Liam and Sofia
outbox   http://127.0.0.1:PORT/outbox     ← every text and email the stack "sent", as an inbox page
backend  http://127.0.0.1:PORT
iOS app  make ios-run API=http://127.0.0.1:PORT
```

Terminal 2, paste the `iOS app` line it printed:

```sh
make ios-run API=http://127.0.0.1:PORT
```

The simulator opens with OneAway signed in as **Emma** (her face top right, the one line "What do you need?"). This builds the app with Supabase switched off for the test persona; your `ios/Config/Local.xcconfig` is not touched. The ports change on every `make real-stack`, so run `make ios-run` again after restarting it.

## The run

| # | Who | Do | You should see |
| -- | -- | -- | -- |
| 1 | **Liam** (Incognito) | Open `<web>/onboarding`, tap **Continue as Liam**. Under payouts tap **Connect Stripe**, then **Back to your setup** | "Stripe is connected." and "Let Emma's quests come to me" switched on. Sofia is already in his contacts |
| 2 | **Emma** (simulator) | Type `An intro to a founder or CEO, for a short chat` on the line, tap **Add a reward or a time**, choose **Cash**, amount `20`, **Done**, then the arrow (**Find my person**) | The split before the button: "$20.00 CAD → $16.00 CAD Helper / $4.00 CAD Scout" and "Stripe test mode. Not real money." |
| 3 | **Emma** | Tap **Hold $20.00 CAD on Stripe's test card** | The live timeline: Scout picked, sent to the Scout |
| 4 | **Liam** | Open the **outbox** and find the email to Liam. Open its `/s/…` link in his Incognito window | The ask, his share, and Sofia picked first, from his own contacts |
| 5 | **Liam** | Write one line of vouch, tap **Vouch**, then **Send it for me** | "Sent". Emma's timeline shows that Liam vouched and names Sofia |
| 6 | **Sofia** (Safari) | Refresh the outbox and find the text to Sofia. Open its `/h/…` link | Who referred her, Liam's own words, her $16.00 share marked as test money |
| 7 | **Sofia** | **Yes, I'll help** | A PIN box. Emma's timeline: Sofia said yes |
| 8 | **Emma** | **Show check-in code** | A QR code and a 6-digit PIN |
| 9 | **Sofia** | Type the PIN, tap **Check in** | **It happened** |
| 10 | **Both** | Tap **It happened** in the app and on Sofia's page | Sofia: "Thank you." The app: the quest completes and **Receipt** appears |
| 11 | **Sofia** | **Claim your reward**, then **Back to your reward** | Her share reads "sent" |
| 12 | **Emma** | Open **Receipt** | Emma → Liam → Sofia, Liam's vouch, the check-in, both confirmations, $16.00 and $4.00, each marked test money |

The outbox page shows each text and email, newest first, and updates by itself. Each link has **Open** and **Copy link** buttons (copy Sofia's into Safari). Liam's link arrives by email because the seeded Liam has no phone number; save one on his setup page and it comes by text instead.

## Also try

- **Sofia says "Not this time".** The quest goes back to Liam, who picks someone else.
- **Emma cancels** (in the app, **More**, then **Cancel quest**) at any point before it completes. Every link stops working and the hold is released.
- **Emma reschedules** after Sofia said yes. Sofia's same link asks her again with the new time.
- **A real phone as Sofia or Liam.** A phone on the same Wi-Fi can open the `192.168…` links. Send the link from the outbox to the phone (AirDrop, Messages). Sofia's phone can also scan the QR on the simulator screen instead of typing the PIN.

## Don't

- Tap **Hold** in the app with test-mode wording on. That opens Stripe's real card form, which needs the real Stripe sandbox; this stack fakes Stripe. To test card entry, use `make ios-ui-card` (iOS) or `npm run e2e:card-form` (web) against the sandbox.
- Point this at the real Supabase project or real keys. `make real-stack` blanks every key on purpose.

## Stop and reset

Ctrl-C in terminal 1 stops everything and deletes the scratch database. The next `make real-stack` starts fresh with the same test people.

## When something is off

| Symptom | Fix |
| -- | -- |
| `make ios-run` says "No backend at …" | Start `make real-stack` first and use the `API=` URL it printed |
| The app shows a sign-in screen | Tap **Continue as test persona "demo_emma"**, or run `make ios-run` again |
| No simulator window | Xcode 27 has no Simulator.app: open `/Applications/Xcode.app/Contents/Applications/DeviceHub.app` |
| A web page looks older than the code | Stop the stack, `rm -rf web/.next`, `make real-stack` |
| No Xcode | Use the web's run screen as Emma instead: open `<web>/` in a normal Chrome window. It has the same hold, PIN and receipt |

The same run is automated as `make real-rehearsal` (web, 17 checks) and `make ios-ui` (the app's own taps).

## Stage: three people on one screen

The same real two-hop, shown so a room can follow it: three phones on the projector, each running what a real user runs, all on this Mac.

```sh
make stage-demo        # STAGE_AI=rules make stage-demo for no model at all
```

| On screen | Who | What it is |
| -- | -- | -- |
| Opening shot | | the website ("You're closer than you think."), in its own window, in front |
| Left | **Emma**, the Requester | the **iOS app** on the iPhone 17e simulator, signed in as Emma |
| Middle | **Liam**, the Scout | iPhone 17 simulator: his inbox, then his Scout page |
| Right | **Sofia**, the Helper | iPhone Air simulator: her inbox, then her Helper page |

What `make stage-demo` sets up:
- **Everything on 127.0.0.1.** Venue Wi-Fi can't break it.
- **Emma's app is built against this stack.** Allow about a minute the first time.
- **Texts and emails stay in the local outbox.** Each simulator shows only that person's messages, and a link opens right there.
- **Stripe is the local stand-in.** Liam's payouts are connected before the show, so both shares are sent at the end.
- **No "Stripe test mode", "test money" or "no real bank details" wording** (`TEST_MODE_LABELS=off`) in the app, the pages or the messages, since everyone on screen is us. Say "test money" out loud in the pitch.
- **The ranking agent is live:** it uses the model and search keys in `.env`. If the network drops, each AI step falls back to its rule.

Arrange the windows once: Emma left, Liam middle, Sofia right. Then:

| # | Who | Tap | The room sees |
| -- | -- | -- | -- |
| 0 | Presenter | Open on the website, full screen if you like. Don't type in it. Then switch to the three phones | "You're closer than you think." and the field of faces |
| Setup | Liam | **Your OneAway setup** (top of his messages), scroll, then Safari's back arrow | Why he can be asked and where Sofia comes from: his own contacts (Sofia among them), "Let Emma's quests come to me" switched on, payouts connected |
| 1 | Emma | Type `I want an intro to a CEO` on the line, **Add a reward or a time**, **Cash**, `100`, **Done** | The split before the button: $100.00 → $80.00 Helper / $20.00 Scout |
| 2 | Emma | **Find my person**, then **Hold $100.00 CAD** | The money held before anyone is asked. With live AI, about 8 s while the agent picks Liam, then Sofia, on the live timeline |
| 3 | Liam | His email arrives: **Open Scout link** | Sofia picked first, from his own contacts |
| 4 | Liam | Type one line of vouch, **Vouch**, then **Send it for me** | His words; "Sent". Emma's timeline: Liam vouched for Sofia |
| 5 | Sofia | Her text arrives: **Open Helper link**, then **Yes, I'll help** | Who vouched for her and what he said; Emma's timeline: Sofia said yes |
| 6 | Emma, then Sofia | **Show check-in code**; Sofia types the PIN, **Check in** | They met |
| 7 | Both | **It happened** in Emma's app and on Sofia's page | Completed |
| 8 | Sofia | **Claim your reward**, then **Back to your reward** | Her share: sent |
| 9 | Emma | **Receipt** | Emma → Liam → Sofia, his vouch, the split |

Don't tap **Not now** or **Cancel quest**: they cancel the quest.

**Real email (on by default when set up).** With `STAGE_SCOUT_EMAIL` and `STAGE_HELPER_EMAIL` in the repo `.env` (git-ignored), Liam's and Sofia's emails are also **really sent** through Resend to those inboxes, and there are no texts, so Sofia's invite is an email too. Everything else stays local.
- Each phone gets a second Safari tab with Gmail, searched to its own address. Sign into Gmail on both phones once; it stays signed in across runs.
- Liam's first tab is still his local inbox, with **Your OneAway setup** for the setup beat; then switch to the Gmail tab for the real email. Allow a few seconds for Gmail to show it (pull to refresh).
- Before the room: send one test (a rehearsal run is enough), find it, and mark it **Not spam** if it landed there.
- Needs the internet. If the venue's is bad: `STAGE_EMAIL=local make stage-demo`, and every message stays in the local inboxes.

**What to say:** "Three people on three phones: Emma asks in the app, Liam vouches from his own contacts, Sofia says yes." The Scout and the Helper are people here (us), not AI.

**Between runs:** Ctrl-C, then `make stage-demo` again for a clean database.

**iOS stage, with a real iPhone as the Helper.** `make stage-demo-ios` is the same stack with two simulators (Rayan's app and Adarsh's inbox) and no simulator for Runbo: no text can reach a real phone here, so a window on the laptop shows Runbo's link as a QR (also printed in the terminal) once the Scout sends. The phone opens it through a `cloudflared` tunnel if that is installed, else over the laptop's Wi-Fi; `STAGE_PUBLIC_ORIGIN=https://…` uses a tunnel you started, `STAGE_TUNNEL=off` skips the tunnel. The three names are read from the seeded database. Runbo's phone ends at "Thank you." (Stripe's stand-in is not reachable from a phone, so skip **Claim your reward**). The exact steps are in `submission/demo-runbook.md`, "iOS stage".

**Automated checks:**
- `make ios-ui-stage` taps Emma's app with the labels off: the reward, the split, the one-tap hold, and the quest sent to the Scout, with no test-money wording.
- `cd web && npm run e2e:stage-ios` runs Runbo's side of the iOS stage headless: the QR page, then a phone-sized browser opening that link on the Wi-Fi address and checking in.
- `cd web && npm run e2e:stage` runs the rest of the flow headless (with the web as the Requester), and checks that no page and no message mentions test money and that each inbox shows only its person's messages.

**If something breaks:** fall back to the agent-stack demo in `submission/demo-runbook.md`.
