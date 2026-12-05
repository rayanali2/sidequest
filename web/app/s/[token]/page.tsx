import { Masthead } from "@/components/masthead";
import { ScoutLink } from "@/components/scout-link";

export const metadata = { title: "OneAway · Scout" };

export default async function ScoutPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <>
      <Masthead><span className="meta">Scout</span></Masthead>
      <main className="stub-shell" data-screen="scout">
        <ScoutLink token={token} />
      </main>
    </>
  );
}
