import { HelperAccept } from "@/components/helper-accept";
import { Masthead } from "@/components/masthead";
import { StillField } from "@/components/still-field";
import { cleanAsk, demoReward, money, queryCents, sampleAsk, validInviteToken } from "@/lib/quest";

export const metadata = { title: "OneAway · A favour, one hop away" };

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
  // The quest's own share, place and time ride on the link. The demo's $16 and Toronto only stand in when a link carries none.
  const share = queryCents(params.share, demoReward.helper);
  const place = cleanAsk(params.place) || "Toronto";
  const time = cleanAsk(params.time) || "this week";
  return (
    <>
      <StillField />
      <Masthead><span className="mode">{token ? "Demo invite" : "Demo preview"}</span></Masthead>
      <main className="stub-shell" data-screen="helper">
        <HelperAccept token={token} ask={ask} requester={from} scout={scout} where={`${place} · ${time}`} share={`${money(share)} CAD`} />
      </main>
    </>
  );
}
