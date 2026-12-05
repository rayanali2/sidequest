import type { Metadata } from "next";
import { LoopView } from "@/components/ai/loop-view";

export const metadata: Metadata = { title: "OneAway · Under the hood" };

export default async function LoopPage({ params }: { params: Promise<{ questId: string }> }) {
  const { questId } = await params;
  return <LoopView questId={questId} />;
}
