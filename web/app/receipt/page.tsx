import Link from "next/link";
import { Masthead } from "@/components/masthead";
import { cleanAsk, demoReward, money, sampleAsk } from "@/lib/quest";

export default async function ReceiptPage({
  searchParams,
}: {
  searchParams: Promise<{ ask?: string | string[] }>;
}) {
  const ask = cleanAsk((await searchParams).ask) || sampleAsk;
  return (
    <>
      <Masthead><span className="meta">Demo receipt</span></Masthead>
      <main className="stub-shell" data-screen="receipt">
        <p className="kicker"><span className="signal" aria-hidden="true" /> Simulated check-in complete</p>
        <article className="stub" aria-labelledby="receipt-title">
          <h1 className="display stub-title" id="receipt-title">Quest complete.</h1>
          <p className="receipt-ask">{ask}</p>
          <p className="deck">You and Ari confirmed the demo favour with a sample PIN.</p>
          <div className="punch-line" aria-hidden="true" />
          <dl className="stub-detail">
            <div><dt>Helper · Ari</dt><dd>{money(demoReward.helper)}</dd></div>
            <div><dt>Scout · Maya</dt><dd>{money(demoReward.scout)}</dd></div>
            <div className="receipt-total"><dt>Total reward</dt><dd>{money(demoReward.total)} CAD</dd></div>
          </dl>
          <p className="stamp">TEST - simulated</p>
          <Link className="quiet-link" href="/"><span aria-hidden="true">←</span> Back to the demo</Link>
        </article>
      </main>
    </>
  );
}
