import { notFound } from "next/navigation";
import { Meet } from "@/components/meet";
import { operatorOk } from "@/lib/operator";

export const dynamic = "force-dynamic";
export const metadata = { title: "OneAway · Just met", robots: { index: false, follow: false } };

/** The operator's page: add a person standing in the room to a Scout's contacts. 404 unless the link carries the operator code. */
export default async function MeetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { code } = await searchParams;
  if (typeof code !== "string" || !operatorOk(code)) notFound();
  return (
    <main className="meet-shell" data-screen="meet">
      <Meet code={code} />
    </main>
  );
}
