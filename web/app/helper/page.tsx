import { HelperAccept } from "@/components/helper-accept";
import { Masthead } from "@/components/masthead";
import { cleanAsk, demoReward, money, sampleAsk, validInviteToken } from "@/lib/quest";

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
  return (
    <>
      <Masthead><span className="mode">{token ? "Demo invite" : "Demo preview"}</span></Masthead>
      <main className="stub-shell" data-screen="helper">
        <HelperAccept token={token} ask={ask} requester={from} scout={scout} where="Toronto · this week" share={`${money(demoReward.helper)} CAD`} />
      </main>
    </>
  );
}
