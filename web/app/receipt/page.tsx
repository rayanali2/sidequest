import Link from "next/link";
import { ArrowRight } from "@/components/icons";
import { Masthead } from "@/components/masthead";
import { StillField } from "@/components/still-field";
import { DjangoReceiptView } from "@/components/receipt-django";
import { Route } from "@/components/route";
import { backendMode } from "@/lib/backend";
import { djangoReceipt } from "@/lib/django/receipt";
import { cleanAsk, demoReward, elapsed, money, queryCents, sampleAsk } from "@/lib/quest";

export const metadata = { title: "OneAway · Receipt" };
export const dynamic = "force-dynamic";

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export default async function ReceiptPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  // A Django quest: the receipt is the backend's own record of what happened, never rebuilt from the link.
  const quest = typeof params.quest === "string" && /^q_[0-9a-f]{16}$/.test(params.quest) ? params.quest : "";
  if (quest && backendMode() === "django") {
    const receipt = await djangoReceipt(quest);
    return (
      <>
        <StillField />
        <Masthead><span className="mode" data-live={Boolean(receipt)}>Receipt</span></Masthead>
        <main className="stub-shell" data-screen="receipt">
          {receipt ? (
            <DjangoReceiptView receipt={receipt} />
          ) : (
            <article className="stub" aria-labelledby="receipt-title">
              <h1 className="display stub-title" id="receipt-title">Couldn’t load this receipt.</h1>
              <p className="lede">Check the connection, then open it again.</p>
              <Link className="button quiet-button" href="/">Home <ArrowRight /></Link>
            </article>
          )}
        </main>
      </>
    );
  }
  const ask = cleanAsk(params.ask) || sampleAsk;
  const requester = cleanAsk(params.from) || "Rayan";
  const helper = cleanAsk(params.helper) || "Runbo Li";
  const scout = cleanAsk(params.scout) || "Rythm Panchal";
  const took = queryCents(params.took, 0);
  // How long each hop took, in seconds: the Scout named, then the Helper named from there.
  const hop1 = queryCents(params.hop1, 0);
  const hop2 = queryCents(params.hop2, 0);
  const helperPay = queryCents(params.helperPay, demoReward.helper);
  const scoutPay = queryCents(params.scoutPay, demoReward.scout);
  // Stripe test-mode ids, present only after a run that made a real test charge. Anything odd is dropped.
  const stripeId = (value: string | string[] | undefined) => (typeof value === "string" && /^[a-z]{2,3}_\w{4,70}$/.test(value) ? value : "");
  const paymentIntent = stripeId(params.pi);
  const helperTransfer = stripeId(params.htr);
  const scoutTransfer = stripeId(params.str);
  return (
    <>
      <StillField />
      <Masthead><span className="mode">Receipt</span></Masthead>
      <main className="stub-shell" data-screen="receipt">
        <article className="stub" aria-labelledby="receipt-title">
          <Route
            label="The route"
            stops={[
              { name: requester, label: first(requester), reached: true },
              { name: scout, label: first(scout), reached: true },
              { name: helper, label: first(helper), reached: true },
            ]}
            hops={hop1 > 0 && hop2 > 0 ? [`${hop1}s`, `${hop2}s`] : undefined}
          />
          {/* The time is the proof, so it leads. */}
          <h1 className="display stub-title" id="receipt-title">
            {took > 0 ? <>{elapsed(took)}<span className="stub-sub">One hop away.</span></> : "One hop away."}
          </h1>
          <p className="receipt-ask">{ask}</p>
          <dl className="stub-detail">
            <div><dt><b>{helper}</b>Helper</dt><dd>{money(helperPay)}</dd></div>
            <div><dt><b>{scout}</b>Scout</dt><dd>{money(scoutPay)}</dd></div>
            <div className="receipt-total"><dt>Total reward</dt><dd>{money(helperPay + scoutPay)} CAD</dd></div>
          </dl>
          {paymentIntent && (
            <dl className="receipt-proof" data-stripe="test">
              <div><dt>Stripe charge</dt><dd>{paymentIntent}</dd></div>
              {helperTransfer && <div><dt>Helper transfer</dt><dd>{helperTransfer}</dd></div>}
              {scoutTransfer && <div><dt>Scout transfer</dt><dd>{scoutTransfer}</dd></div>}
            </dl>
          )}
          <Link className="button quiet-button" href="/">Ask again <ArrowRight /></Link>
        </article>
      </main>
    </>
  );
}
