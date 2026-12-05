import { Masthead } from "@/components/masthead";
import { StillField } from "@/components/still-field";
import { HelperLink } from "@/components/helper-link";

export const metadata = { title: "OneAway · Helper" };

export default async function HelperTokenPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <>
      <StillField />
      <Masthead />
      <main className="stub-shell" data-screen="helper">
        <HelperLink token={token} />
      </main>
    </>
  );
}
