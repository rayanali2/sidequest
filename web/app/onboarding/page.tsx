import { Masthead } from "@/components/masthead";
import { Onboarding } from "@/components/onboarding";

export const metadata = { title: "OneAway · Scout setup" };

export default function OnboardingPage() {
  return (
    <>
      <Masthead />
      <main className="stub-shell" data-screen="onboarding">
        <Onboarding />
      </main>
    </>
  );
}
