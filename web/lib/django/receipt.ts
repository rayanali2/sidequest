import type { components } from "./schema";
import { djangoClient, djangoQuestId } from "./client";
import { requesterHeadersForPage } from "./identity";

/** The receipt as Django records it: the real path, the vouch, the evidence, the outcome and the split. */
export type DjangoReceipt = components["schemas"]["Receipt"];

/** Server-side only. `id` is the web's quest id (`q_` + 16 hex). Undefined when the quest can't be found or read. */
export async function djangoReceipt(id: string): Promise<DjangoReceipt | undefined> {
  try {
    const who = await requesterHeadersForPage();
    const uuid = await djangoQuestId(id, who);
    if (!uuid) return undefined;
    const { data } = await djangoClient(who).GET("/api/quests/{quest_id}/receipt", { params: { path: { quest_id: uuid } } });
    return data;
  } catch {
    return undefined;
  }
}
