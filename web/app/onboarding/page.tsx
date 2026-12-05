import { Masthead } from "@/components/masthead";
import { StillField } from "@/components/still-field";
import { Onboarding } from "@/components/onboarding";

export const metadata = { title: "OneAway · Scout setup" };

export default function OnboardingPage() {
  return (
    <>
      <StillField />
      <Masthead />
      <main className="stub-shell" data-screen="onboarding">
        <Onboarding />
      </main>
    </>
  );
}
