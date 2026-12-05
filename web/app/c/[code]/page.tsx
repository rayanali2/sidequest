import { Masthead } from "@/components/masthead";
import { StillField } from "@/components/still-field";
import { CheckinLink } from "@/components/checkin-link";

export const metadata = { title: "OneAway · Check in" };

export default async function CheckinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return (
    <>
      <StillField />
      <Masthead><span className="meta">Check in</span></Masthead>
      <main className="stub-shell" data-screen="checkin">
        <CheckinLink code={code} />
      </main>
    </>
  );
}
