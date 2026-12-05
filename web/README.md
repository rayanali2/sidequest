# OneAway web prototype

```sh
npm ci
npm run build
npm run start -- --hostname 0.0.0.0
```

The requester screen is at `/`, the standalone Helper preview is at `/helper`, and the simulated receipt is at `/receipt`. For a phone on the same Wi-Fi, open `http://<computer-LAN-IP>:3000/helper`. Open the requester on that same LAN origin to share a Helper preview URL that includes the current ask.

Enter an ask and select **Run quest** once. The run ranks a Scout, finds a Helper through the Scout, sends the ask, simulates acceptance and PIN check-in, and displays the CAD split. The fixture uses fictional contacts and a $20 test reward. The Helper preview demonstrates the Helper’s action independently.

## Event stream

Set `ONEAWAY_AGENT_URL` in `.env.local` or in the web server environment to use the agent service. The browser keeps its connection on the OneAway origin, so the agent can run on the same computer over loopback. The web server starts `POST /quests/run` and proxies the agent’s SSE stream to the browser. When running the [agent demo](../agent/DEMO.md) on a LAN, set the agent’s `PUBLIC_BASE_URL` to its LAN origin so its signed Helper invite opens on the phone. Set `SIM_DELAY_MS=15000` to allow time for the Helper to accept before the simulated cast acts. After a phone accepts, the agent still simulates the PIN check-in so the run reaches the receipt.

The UI falls back to the bundled full run when the agent is unset, unavailable, or does not open the event stream within three seconds. If the stream breaks halfway through, the fixture replays a complete sample sequence.
The interface gives each step time to appear, even when the agent sends several events in one batch.

## Parts to lift

- `app/globals.css` defines the palette, system typography, spacing, controls, relay and motion tokens.
- `components/ui/endless.tsx` uses the supplied 3D corridor with candidate artwork and live copy passed as props. It skips tweening with reduced motion.
- `components/ui/team-showcase.tsx` uses the supplied member grid with candidates from the run. The artwork is generated locally from fictional candidate records.
- `lib/quest.ts` defines `QuestEvent` and the fixture. `lib/agent-stream.ts` translates SSE frames to the same event type.
- `screenshots/` contains the requester entry, search, completed run, Helper preview, and receipt at 390px and 1280px.
