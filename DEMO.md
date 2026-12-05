# Try OneAway locally

The whole loop on one Mac, by hand: Rayan asks in the **iOS app**, Rythm (the Scout) and Runbo (the Helper) answer on the **web**, like they would on their phones. Nothing reaches a real person or service: texts and emails land in a local outbox, Stripe is a local stand-in, the database is a scratch copy with seeded test people, and the ranking uses recorded model answers.

For the stage demo, see `submission/demo-runbook.md`. For a run with real phones, real texts and the Stripe sandbox, see `submission/real-run.md`.

## Who uses what

| Person | Client | On this Mac |
| -- | -- | -- |
| **Rayan**, the Requester | iOS app | the iPhone simulator |
| **Rythm Panchal**, the Scout (Rayan's friend) | web, on her phone | a Chrome **Incognito** window |
| **Runbo Li**, the Helper (a CEO in Rythm's contacts) | web link, no account, no app | **Safari** (or another browser) |

Each person needs their own browser window because the web remembers who is signed in.

## Once

```sh
make install          # backend (uv) and web (npm) dependencies
```

You need Xcode with the iPhone 17e simulator (`SIM="iPhone 17"` to use another), `uv`, Node 22+, and Python 3.

## Start it

Terminal 1:

```sh
rm -rf web/.next      # only after pulling new web code: the stack reuses an existing web build
make real-stack
```

After about 15 seconds (a minute if it has to build the web), it prints:

```
web      http://192.168.x.x:PORT          ← open this for Rythm and Runbo
outbox   http://127.0.0.1:PORT/outbox     ← every text and email the stack "sent", as an inbox page
backend  http://127.0.0.1:PORT
iOS app  make ios-run API=http://127.0.0.1:PORT
```

Terminal 2, paste the `iOS app` line it printed:

```sh
make ios-run API=http://127.0.0.1:PORT
```

The simulator opens with OneAway signed in as **Rayan** ("Hi, Rayan"). This builds the app with Supabase switched off for the test persona; your `ios/Config/Local.xcconfig` is not touched. The ports change on every `make real-stack`, so run `make ios-run` again after restarting it.

## The run

| # | Who | Do | You should see |
| -- | -- | -- | -- |
| 1 | **Rythm** (Incognito) | Open `<web>/onboarding`, tap **Continue as Rythm**. Under payouts tap **Connect Stripe**, then **Back to your setup** | "Stripe is connected." and "Let Rayan's quests come to me" switched on. Runbo is already in her contacts |
| 2 | **Rayan** (simulator) | **New quest**. Type `An intro to a founder or CEO, for a short chat`, choose **Cash**, amount `20`, tap **Find my person** | The split before the button: "$20.00 CAD → $16.00 CAD Helper / $4.00 CAD Scout" and "Stripe test mode. Not real money." |
| 3 | **Rayan** | Tap **Hold $20.00 CAD on Stripe's test card** | The live timeline: Scout picked, sent to the Scout |
| 4 | **Rythm** | Open the **outbox** and find the email to Rythm. Open its `/s/…` link in her Incognito window | The ask, her share, and Runbo picked first, from her own contacts |
| 5 | **Rythm** | Write one line of vouch, tap **Vouch**, then **Send it for me** | "Sent". Rayan's timeline shows that Rythm vouched and names Runbo |
| 6 | **Runbo** (Safari) | Refresh the outbox and find the text to Runbo. Open its `/h/…` link | Who referred him, Rythm's own words, his $16.00 share marked as test money |
| 7 | **Runbo** | **Yes, I'll help** | A PIN box. Rayan's timeline: Runbo said yes |
| 8 | **Rayan** | **Show check-in code** | A QR code and a 6-digit PIN |
| 9 | **Runbo** | Type the PIN, tap **Check in** | **It happened** |
| 10 | **Both** | Tap **It happened** in the app and on Runbo's page | Runbo: "Thank you." The app: the quest completes and **Receipt** appears |
| 11 | **Runbo** | **Claim your reward**, then **Back to your reward** | His share reads "sent" |
| 12 | **Rayan** | Open **Receipt** | Rayan → Rythm → Runbo, Rythm's vouch, the check-in, both confirmations, $16.00 and $4.00, each marked test money |

The outbox page shows each text and email, newest first, and updates by itself. Each link has **Open** and **Copy link** buttons (copy Runbo's into Safari). Rythm's link arrives by email because the seeded Rythm has no phone number; save one on her setup page and it comes by text instead.

## Also try

- **Runbo says "Not this time".** The quest goes back to Rythm, who picks someone else.
- **Rayan cancels** (in the app, **More**, then **Cancel quest**) at any point before it completes. Every link stops working and the hold is released.
- **Rayan reschedules** after Runbo said yes. Runbo's same link asks him again with the new time.
- **A real phone as Runbo or Rythm.** A phone on the same Wi-Fi can open the `192.168…` links. Send the link from the outbox to the phone (AirDrop, Messages). Runbo's phone can also scan the QR on the simulator screen instead of typing the PIN.

## Don't

- Tap **Enter a card** in the app. That opens Stripe's real card form, which needs the real Stripe sandbox; this stack fakes Stripe. To test card entry, use `make ios-ui-card` (iOS) or `npm run e2e:card-form` (web) against the sandbox.
- Point this at the real Supabase project or real keys. `make real-stack` blanks every key on purpose.

## Stop and reset

Ctrl-C in terminal 1 stops everything and deletes the scratch database. The next `make real-stack` starts fresh with the same test people.

## When something is off

| Symptom | Fix |
| -- | -- |
| `make ios-run` says "No backend at …" | Start `make real-stack` first and use the `API=` URL it printed |
| The app shows a sign-in screen | Tap **Continue as test persona "demo_rayan"**, or run `make ios-run` again |
| No simulator window | Xcode 27 has no Simulator.app: open `/Applications/Xcode.app/Contents/Applications/DeviceHub.app` |
| A web page looks older than the code | Stop the stack, `rm -rf web/.next`, `make real-stack` |
| No Xcode | Use the web's run screen as Rayan instead: open `<web>/` in a normal Chrome window. It has the same hold, PIN and receipt |

The same run is automated as `make real-rehearsal` (web, 17 checks) and `make ios-ui` (the app's own taps).
