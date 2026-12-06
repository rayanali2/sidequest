# OneAway iOS (Requester app)

The SwiftUI app the Requester uses: sign in, invite and confirm friends, type the ask on one line, watch the route light up (you, the Scout, the Helper), show the check-in QR and PIN, confirm it happened, and read the receipt. It follows the web's composition (`submission/ios-alignment.md`): faces on a route, one serif line for the moment, one action at the thumb. The full log of what happened is behind "More" on the quest. Scouts and Helpers use the web.

## Layout

| Path | What it is |
| -- | -- |
| `OneAwayKit/` | A Swift package with everything the app knows about the API: models, the client, the live-event stream and the timeline logic. No UI and no third-party code, so its tests run on a Mac in seconds. |
| `OneAway/` | The SwiftUI app: config, session (Supabase Auth), screens. |
| `Config/App.xcconfig` | Build settings the app reads at launch. Safe defaults only. |
| `project.yml` | The Xcode project is generated from this with [XcodeGen](https://github.com/yonaskolb/XcodeGen). |

## Run it

```sh
brew install xcodegen                 # once
make ios                              # regenerates ios/OneAway.xcodeproj
make migrate seed                     # once: the database and the test personas
make backend-offline                  # the API on localhost:8000, with no outside service (see below)
open ios/OneAway.xcodeproj            # run the OneAway scheme on a simulator
```

`make backend-offline` blanks every outside-service key, so tapping around can't charge the Stripe sandbox or send an email or text. `make backend` uses whatever keys are in `.env`: with a Stripe test key, a cash quest then asks for the card hold before anyone is asked.

With no Supabase project configured, a Debug build offers "Continue as test persona" (`demo_rayan`). That only works against a local backend running with `DJANGO_DEBUG` and `DEV_AUTH_ENABLED`, and never exists in a Release build.

To use real sign-in or a real phone, copy `Config/Local.xcconfig.example` to `Config/Local.xcconfig` (ignored by git) and set:

- `API_BASE_URL`: the Mac's LAN address or a tunnel. A phone can't reach `localhost`.
- `SUPABASE_URL` and `SUPABASE_ANON_KEY`: both are public by design. No server key ever goes in the app.
- `DEVELOPMENT_TEAM`: your Apple team, to install on a device.

With Supabase set, the app signs people in with an email and a password; "New here? Create an account" makes one. In Supabase, keep the Email provider on and turn "Confirm email" off (Authentication → Sign In / Providers), so a new account works at once with no email sent. There's no Apple or Google sign-in in the app.

Edit `project.yml`, not the `.xcodeproj`, then run `make ios`. The generated project is committed so it opens without XcodeGen.

## Holding the reward

With Stripe on, a cash quest asks for a card hold before anyone is asked. The quest screen offers two ways:

- **Hold $20**: with the stage's labels off, one tap and the backend confirms Stripe's test Visa. With test-mode wording on, it opens Stripe's own card form (below), and a quiet link, "Use Stripe's test card", does the one-tap hold.
- **Stripe's own card form** (PaymentSheet, `StripePaymentSheet` 26.16.1, pinned). Card details go to Stripe, never to OneAway; a bank check (3-D Secure) opens in the sheet and returns through `oneaway://stripe-redirect`. It needs `STRIPE_PUBLISHABLE_KEY` (a `pk_test_` key) on the backend, which hands it to the app with the PaymentIntent's client secret. Test card: 4242 4242 4242 4242, any future date, any CVC.

## Tests

```sh
make ios-test        # swift test in ios/OneAwayKit (no simulator, no backend)
make ios-ui-card     # Stripe's card form in a simulator, against the Stripe sandbox (needs a backend with Stripe keys)
make ios-ui          # real taps in a simulator through the whole loop (needs `make migrate seed`, then `make backend-offline` running)
make ios-ui-signin   # real taps through email + password sign-in; starts its own fake Supabase and key-free backend
```

`make ios-ui-signin` makes an account, signs out, tries the same address again and a wrong password, then signs back in, all against `scripts/fake-supabase.py`, never your real Supabase project. Any other test run skips it.

`make ios-ui` taps everything the Requester does (the composer line and the reward sheet, the one action on the quest screen, check-in code, "It happened", receipt, friends) while the test plays the Scout and the Helper over the API. It skips itself when no local backend with seeded personas is running. `make ios-ui SHOTS=/some/folder` also saves a screenshot of each screen there (the committed ones in `web/screenshots/ios-*.png` are from an iPhone 16e, 390 pt wide: `make ios-ui SIM="iPhone 16e" SHOTS=...`; the sign-in one comes from `make ios-ui-signin SIM="iPhone 16e" SHOTS=...`).

Debug builds also take two launch arguments, used by the UI test and handy for screenshots: `--test-persona` signs straight in as the test persona, and `--open <link>` behaves as if that link had opened the app. The links the app understands are `oneaway://quest/<id>` (that quest's screen) and `oneaway://new` (the composer, focused). A link that arrives before sign-in is held until after it.

The tests decode JSON files in `OneAwayKit/Tests/OneAwayKitTests/Fixtures`. Those files are real API responses written by `backend/core/test_ios_fixtures.py`, which also fails the backend's CI when the API's shape drifts from them. After an intended API change:

```sh
cd backend && UPDATE_IOS_FIXTURES=1 uv run python manage.py test core.test_ios_fixtures
make ios-test        # then fix the Swift models
```

## How the client behaves

- **Errors:** every failure is one `APIError` with the server's `code` and message. Offline and unreadable answers get their own codes.
- **Sign-in expiry:** an expired token is refreshed once and the call retried. If that fails the person is signed out, never left half signed in.
- **Unknown values:** a status or event type this build doesn't know decodes as `.unknown` or a plain row. It never crashes.
- **Money:** integer cents plus a currency code, never a `Double`.
- **Live timeline:** the stream resumes with `Last-Event-ID` after a drop, backs off, falls back to polling after three failed connections, and tries the stream again later. Events are unique by id and shown in server order.
