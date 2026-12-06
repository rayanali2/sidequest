import Link from "next/link";
import { Masthead } from "@/components/masthead";

export const metadata = { title: "OneAway · Support" };

// The support page App Store Connect links to. Same contact as /privacy.
const CONTACT = "stanhackathon@gmail.com";

export default function SupportPage() {
  return (
    <>
      <Masthead />
      <main className="stub-shell legal" data-screen="support">
        <h1 className="display stub-title">Support</h1>
        <p className="lede" data-long="true">
          A question, a bug, or an ask that didn’t go the way you expected? Write to us and a person will answer.
        </p>

        <h2>Get in touch</h2>
        <p>
          Email <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. If you’re testing through TestFlight, you can also take
          a screenshot in the app and send it as feedback.
        </p>

        <h2>Good to know</h2>
        <ul>
          <li>
            <strong>Payments are in test mode.</strong> This beta uses Stripe’s test mode, so no real money moves.
          </li>
          <li>
            <strong>Signing in.</strong> The iPhone app signs in with your email and a password.
          </li>
          <li>
            <strong>Deleting your account.</strong> Email us and we’ll remove your account and everything tied to it.
          </li>
        </ul>

        <p>
          How OneAway handles your information: <Link href="/privacy">Privacy</Link>.
        </p>
      </main>
    </>
  );
}
