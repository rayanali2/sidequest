import Link from "next/link";
import { ArrowRight } from "@/components/icons";
import { Masthead } from "@/components/masthead";
import { Route } from "@/components/route";
import { cleanAsk, demoReward, money, queryCents, sampleAsk } from "@/lib/quest";

export const metadata = { title: "OneAway · Receipt" };

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export default async function ReceiptPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const ask = cleanAsk(params.ask) || sampleAsk;
  const requester = cleanAsk(params.from) || "Rayan";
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
      <Masthead><span className="mode">Demo receipt</span></Masthead>
      <main className="stub-shell" data-screen="receipt">
        <article className="stub" aria-labelledby="receipt-title">
          <Route
            label="The route"
            stops={[
              { name: requester, label: first(requester), reached: true },
              { name: scout, label: first(scout), reached: true },
              { name: helper, label: first(helper), reached: true },
            ]}
          />
          <h1 className="display stub-title" id="receipt-title">One hop away.</h1>
          <p className="receipt-ask">{ask}</p>
          <dl className="stub-detail">
            <div><dt><b>{helper}</b>Helper</dt><dd>{money(helperPay)}</dd></div>
            <div><dt><b>{scout}</b>Scout</dt><dd>{money(scoutPay)}</dd></div>
            <div className="receipt-total"><dt>Total reward</dt><dd>{money(helperPay + scoutPay)} CAD</dd></div>
          </dl>
          {paymentIntent && (
            <dl className="receipt-proof" data-stripe="test">
              <div><dt>Stripe test charge</dt><dd>{paymentIntent}</dd></div>
              {helperTransfer && <div><dt>Helper transfer</dt><dd>{helperTransfer}</dd></div>}
              {scoutTransfer && <div><dt>Scout transfer</dt><dd>{scoutTransfer}</dd></div>}
            </dl>
          )}
          <p className="helper-text">{paymentIntent ? "Stripe test mode, no real money" : "Test reward, simulated"}{took > 0 ? ` · ${took}s from ask to yes` : ""}</p>
          <Link className="button quiet-button" href="/">Ask again <ArrowRight /></Link>
        </article>
      </main>
    </>
  );
}
