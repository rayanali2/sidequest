import { djangoHeaders } from "@/lib/django/client";
import { sessionHeaders, visitorHeaders } from "@/lib/session";

/**
 * Whose quest this is. Someone signed in on this browser runs and reads their own quests. With nobody
 * signed in (the stage laptop), the server's own identity is used, as before: ONEAWAY_DJANGO_BEARER or
 * the seeded demo persona. Django decides what each identity may see; a quest is only ever readable by
 * its own requester.
 */
export async function requesterHeaders(): Promise<Record<string, string>> {
  return (await sessionHeaders()) ?? djangoHeaders();
}

/** The same for a page render, where cookies can't be rewritten: no token refresh, just what is in hand. */
export async function requesterHeadersForPage(): Promise<Record<string, string>> {
  return (await visitorHeaders()) ?? djangoHeaders();
}
