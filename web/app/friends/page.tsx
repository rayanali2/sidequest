import { Friends } from "@/components/friends";
import { Masthead } from "@/components/masthead";

export const metadata = { title: "OneAway · Friends" };

export default function FriendsPage() {
  return (
    <>
      <Masthead />
      <main className="stub-shell" data-screen="friends">
        <Friends />
      </main>
    </>
  );
}
