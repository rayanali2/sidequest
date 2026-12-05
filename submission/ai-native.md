# OneAway: Most AI Native

One ask, typed or spoken. No button per step. Every hop is an agent decision, shown with the tool that acted, how long it took, and whether the answer was live or recorded.

## What the AI decides
- **Ask:** filler, reward and time are parsed; Claude Haiku 5.5 structures it.
- **Scout:** Claude Sonnet 5.5 ranks the requester's contacts. The shortlist and each reason appear on screen.
- **Helper:** Sonnet ranks the Scout's contacts. Grok CLI looks up the public profile.
- **Invite:** Haiku drafts the Helper note and the Scout's vouch. The agent chooses the channel.
- **Finish:** accept, PIN check-in and the 80/20 split (Stripe test mode with a key). The model writes one closing sentence.

## The loops
Each hop is a plan → act → observe loop: the agent plans once the last hop observed, calls a model or tool, then reads the result. Press **L** (or open `/loop/<quest id>` on a second screen) to see twelve cells light up with real tools and timings.

## Tools
OpenRouter (Claude), Grok CLI, ElevenLabs (the agent speaks each hop through a server proxy; browser speech otherwise), Stripe test mode.

## Live versus recorded
Every model and tool call has a recorded fallback, so the demo never stalls. Fallbacks are marked on screen. Hand-written fallback rows for two placeholder contacts are noted in the fixture.

`/metrics` reports every call's latency (p50, p95, mean) and live share.
