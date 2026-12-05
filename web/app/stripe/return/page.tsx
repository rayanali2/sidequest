import { ClaimReturn } from "@/components/claim-return";
import { Masthead } from "@/components/masthead";

export const metadata = { title: "OneAway · Stripe" };

/**
 * Where Stripe's hosted onboarding (test mode) sends people back: `?state=done` when they finished,
 * `?state=refresh` when its link expired. Nothing is decided here: the Helper's own link (or the Scout's
 * settings) reads the account back from Stripe and sends any share that was waiting.
 */
export default async function StripeReturnPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const expired = (await searchParams).state === "refresh";
  return (
    <>
      <Masthead><span className="mode">Stripe test mode</span></Masthead>
      <main className="stub-shell" data-screen="stripe-return">
        <article className="stub" aria-labelledby="stripe-title">
          <h1 className="display stub-title" id="stripe-title">{expired ? "That link expired." : "You’re set."}</h1>
          <p className="lede">
            {expired
              ? "Go back to your OneAway link and tap Claim again for a fresh one."
              : "Go back to your OneAway link. Your share is sent as soon as Stripe says the account is ready."}
          </p>
          <p className="helper-text">Test mode: no real bank details and no real money.</p>
          <ClaimReturn />
        </article>
      </main>
    </>
  );
}
