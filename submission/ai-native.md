# OneAway: Most AI Native

One ask, typed or spoken. No button per step. Every hop is an agent decision, shown with the tool that acted, how long it took, and whether the answer was live or recorded.

## What the AI decides
- **Ask:** filler, reward and time are parsed; Claude Haiku 5.5 structures it.
- **Scout:** Claude Sonnet 5.5 ranks the requester's contacts. The shortlist and each reason appear on screen. The route follows the ask: the designer ask goes through Jimmy Chung, the video ask through Rythm Panchal.
- **Helper:** Sonnet ranks the Scout's contacts. Grok CLI looks up the public profile; when the lookup is live, its first sentence and the host it came from show under "Asking Runbo." (nothing shows for a recorded answer).
- **No match:** a Helper scoring under the threshold (35 of 100) is not a match. The run ends on "Nobody one away yet." and sends no invite, rather than inventing a Helper.
- **Invite:** Haiku drafts the Helper note and the Scout's vouch. The agent chooses the channel.
- **Finish:** accept, PIN check-in and the 80/20 split (Stripe test mode with a key). A person on a phone can take over the Helper's yes and check-in; the agent waits and does not answer for them. The model writes one closing sentence.

## The loops
Each hop is a plan → act → observe loop: the agent plans once the last hop observed, calls a model or tool, then reads the result. Press **L** (or open `/loop/<quest id>` on a second screen) to see twelve cells light up with real tools and timings.

## Tools
OpenRouter (Claude), Grok CLI, ElevenLabs (the agent speaks each hop through a server proxy; browser speech otherwise), Stripe test mode.

## Live versus recorded
Every model and tool call has a recorded fallback, so the demo never stalls. The loop view marks each call live or recorded. The four preset asks have recorded scores, so their routes hold when a model is slow or down; any other ask depends on the live model. Hand-written fallback rows for two placeholder contacts are noted in the fixture.

`/metrics` reports every call's latency (p50, p95, mean) and live share.
