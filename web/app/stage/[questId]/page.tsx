import type { Metadata } from "next";
import { StageView } from "@/components/stage-view";

export const metadata: Metadata = { title: "OneAway · Stage" };

export default async function StagePage({ params }: { params: Promise<{ questId: string }> }) {
  const { questId } = await params;
  return <StageView questId={questId} />;
}
