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
  const scout = cleanAsk(params.scout) || "Rythm Panchal";
  const from = cleanAsk(params.from) || "Rayan";
  return (
    <>
      <Masthead><span className="meta">{token ? "Demo invite" : "Demo preview"}</span></Masthead>
      <main className="stub-shell" data-screen="helper">
        <p className="kicker"><span className="signal" aria-hidden="true" /> {scout} vouched for {from}</p>
        <article className="stub" aria-labelledby="ask-title">
          <h1 className="display stub-title" id="ask-title">{ask}</h1>
          <p className="deck">{from} asked {scout}, and {scout} thought of you. Can you help?</p>
          <dl className="stub-detail">
            <div><dt>Where</dt><dd>Toronto · this week</dd></div>
            <div><dt>Your time</dt><dd>5 minutes</dd></div>
            <div><dt>Your share <span className="meta">· test</span></dt><dd className="amount">{money(demoReward.helper)} CAD</dd></div>
          </dl>
          <HelperAccept token={token} />
        </article>
      </main>
    </>
  );
}
