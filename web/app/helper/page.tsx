import { HelperAccept } from "@/components/helper-accept";
import { Masthead } from "@/components/masthead";
import { cleanAsk, demoReward, money, sampleAsk } from "@/lib/quest";

export default async function HelperPage({
  searchParams,
}: {
  searchParams: Promise<{ ask?: string | string[] }>;
}) {
  const ask = cleanAsk((await searchParams).ask) || sampleAsk;
  return (
    <>
      <Masthead><span className="meta">Demo preview</span></Masthead>
      <main className="stub-shell" data-screen="helper">
        <p className="kicker"><span className="signal" aria-hidden="true" /> Helper link · no install</p>
        <article className="stub" aria-labelledby="ask-title">
          <h1 className="display stub-title" id="ask-title">{ask}</h1>
          <p className="deck">Maya, a sample Scout you know, vouched for the requester. Can you help in person?</p>
          <dl className="stub-detail">
            <div><dt>Meet-up</dt><dd>Demo Hall · today, 3 pm</dd></div>
            <div><dt>Your time</dt><dd>5 minutes</dd></div>
            <div><dt>Helper share <span className="meta">· Test</span></dt><dd className="amount">{money(demoReward.helper)} CAD</dd></div>
          </dl>
          <HelperAccept />
        </article>
      </main>
    </>
  );
}
