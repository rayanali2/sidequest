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
  const helper = cleanAsk(params.helper) || "Runbo Li";
  const scout = cleanAsk(params.scout) || "Rythm Panchal";
  const took = queryCents(params.took, 0);
  const helperPay = queryCents(params.helperPay, demoReward.helper);
  const scoutPay = queryCents(params.scoutPay, demoReward.scout);
  // Stripe test-mode ids, present only after a run that made a real test charge. Anything odd is dropped.
  const stripeId = (value: string | string[] | undefined) => (typeof value === "string" && /^[a-z]{2,3}_\w{4,70}$/.test(value) ? value : "");
  const paymentIntent = stripeId(params.pi);
  const helperTransfer = stripeId(params.htr);
  const scoutTransfer = stripeId(params.str);
  return (
    <>
      <Masthead><span className="meta">Demo receipt</span></Masthead>
      <main className="stub-shell" data-screen="receipt">
        <p className="kicker"><span className="signal" aria-hidden="true" /> Quest complete</p>
        <article className="stub" aria-labelledby="receipt-title">
          <h1 className="display stub-title" id="receipt-title">One hop away.</h1>
          <p className="receipt-ask">{ask}</p>
                    <div className="punch-line" aria-hidden="true" />
          <p className="meta">You → {scout} → {helper}{took > 0 ? ` · ${took}s` : ""}</p>
          <dl className="stub-detail">
            <div><dt>Helper · {helper}</dt><dd>{money(helperPay)}</dd></div>
            <div><dt>Scout · {scout}</dt><dd>{money(scoutPay)}</dd></div>
            <div className="receipt-total"><dt>Total reward</dt><dd>{money(helperPay + scoutPay)} CAD</dd></div>
          </dl>
          {paymentIntent ? (
            <p className="meta" data-stripe="test">
              Stripe test mode · charge {paymentIntent}
              {helperTransfer ? ` · Helper transfer ${helperTransfer}` : ""}
              {scoutTransfer ? ` · Scout transfer ${scoutTransfer}` : ""}
            </p>
          ) : null}
          <p className="stamp">Test · simulated</p>
          <Link className="quiet-link" href="/"><span aria-hidden="true">←</span> Back to the demo</Link>
        </article>
      </main>
    </>
  );
}
