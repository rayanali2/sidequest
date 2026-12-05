import Link from "next/link";
import { Masthead } from "@/components/masthead";
import { cleanAsk, demoReward, money, queryCents, sampleAsk } from "@/lib/quest";

export default async function ReceiptPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ask = cleanAsk(params.ask) || sampleAsk;
  const helper = cleanAsk(params.helper) || "Alicia Romero";
  const scout = cleanAsk(params.scout) || "Nitya";
  const helperPay = queryCents(params.helperPay, demoReward.helper);
  const scoutPay = queryCents(params.scoutPay, demoReward.scout);
  return (
    <>
      <Masthead><span className="meta">Demo receipt</span></Masthead>
      <main className="stub-shell" data-screen="receipt">
        <p className="kicker"><span className="signal" aria-hidden="true" /> Simulated check-in complete</p>
        <article className="stub" aria-labelledby="receipt-title">
          <h1 className="display stub-title" id="receipt-title">Quest complete.</h1>
          <p className="receipt-ask">{ask}</p>
          <p className="deck">You and {helper} confirmed the demo favour with a sample PIN.</p>
          <div className="punch-line" aria-hidden="true" />
          <dl className="stub-detail">
            <div><dt>Helper · {helper}</dt><dd>{money(helperPay)}</dd></div>
            <div><dt>Scout · {scout}</dt><dd>{money(scoutPay)}</dd></div>
            <div className="receipt-total"><dt>Total reward</dt><dd>{money(helperPay + scoutPay)} CAD</dd></div>
          </dl>
          <p className="stamp">TEST - simulated</p>
          <Link className="quiet-link" href="/"><span aria-hidden="true">←</span> Back to the demo</Link>
        </article>
      </main>
    </>
  );
}
