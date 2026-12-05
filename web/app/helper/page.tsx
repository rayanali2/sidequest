import { HelperAccept } from "@/components/helper-accept";
import { Masthead } from "@/components/masthead";
import { cleanAsk, demoReward, money, sampleAsk, validInviteToken } from "@/lib/quest";

export default async function HelperPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ask = cleanAsk(params.ask) || sampleAsk;
  const token = validInviteToken(params.token) ? params.token : undefined;
  const scout = cleanAsk(params.scout) || "Maya";
  return (
    <>
      <Masthead><span className="meta">{token ? "Demo invite" : "Demo preview"}</span></Masthead>
      <main className="stub-shell" data-screen="helper">
        <p className="kicker"><span className="signal" aria-hidden="true" /> Helper link · no install</p>
        <article className="stub" aria-labelledby="ask-title">
          <h1 className="display stub-title" id="ask-title">{ask}</h1>
          <p className="deck">{scout}, the demo Scout, vouched for the requester. Can you help?</p>
          <dl className="stub-detail">
            <div><dt>Meet-up</dt><dd>{token ? "Toronto · this week" : "Demo Hall · today, 3 pm"}</dd></div>
            {!token && <div><dt>Your time</dt><dd>5 minutes</dd></div>}
            <div><dt>Helper share <span className="meta">· Test</span></dt><dd className="amount">{money(demoReward.helper)} CAD</dd></div>
          </dl>
          <HelperAccept token={token} />
        </article>
      </main>
    </>
  );
}
