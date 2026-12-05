import { FriendInvite } from "@/components/friend-invite";
import { Closed } from "@/components/invite-card";
import { Masthead } from "@/components/masthead";
import { StillField } from "@/components/still-field";
import { djangoBase } from "@/lib/django/client";

export const metadata = { title: "OneAway · Invite" };
export const dynamic = "force-dynamic";

type Inviter = { id: number; display_name: string; photo_url: string | null };

/** Who sent this invite: name and photo only. Public, so the page can greet before anyone signs in. */
async function inviterFor(token: string): Promise<Inviter | "invalid" | "unreachable"> {
  if (!/^[\w.:-]{8,512}$/.test(token)) return "invalid";
  try {
    const response = await fetch(`${djangoBase()}/api/invites/friend/${encodeURIComponent(token)}`, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    if (response.status === 404) return "invalid";
    const inviter = response.ok ? ((await response.json()) as { inviter?: Inviter }).inviter : undefined;
    return inviter?.id ? inviter : "unreachable";
  } catch {
    return "unreachable";
  }
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const token = decodeURIComponent((await params).token);
  const inviter = await inviterFor(token);
  return (
    <>
      <StillField />
      <Masthead />
      <main className="stub-shell" data-screen="invite">
        {inviter === "invalid" ? (
          <Closed title="This invite link isn’t valid." hint="Ask your friend to send it again." />
        ) : inviter === "unreachable" ? (
          <Closed title="Couldn’t open this invite." hint="Check your connection, then open it again." />
        ) : (
          <FriendInvite token={token} inviter={inviter} />
        )}
      </main>
    </>
  );
}
