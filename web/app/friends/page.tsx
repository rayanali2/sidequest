import { Friends } from "@/components/friends";
import { Masthead } from "@/components/masthead";
import { StillField } from "@/components/still-field";

export const metadata = { title: "OneAway · Friends" };

export default function FriendsPage() {
  return (
    <>
      <StillField />
      <Masthead />
      <main className="stub-shell" data-screen="friends">
        <Friends />
      </main>
    </>
  );
}
