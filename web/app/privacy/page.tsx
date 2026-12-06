import Link from "next/link";
import { Masthead } from "@/components/masthead";

export const metadata = { title: "OneAway · Privacy" };

// The privacy policy App Store Connect links to (TestFlight public link, later the App Store listing).
// Keep it true to the code: backend/accounts, contacts, quests and rewards models, and the services in
// deploy/gcp/push.sh. Change "Last updated" with any edit.
const CONTACT = "stanhackathon@gmail.com";

export default function PrivacyPage() {
  return (
    <>
      <Masthead />
      <main className="stub-shell legal" data-screen="privacy">
        <h1 className="display stub-title">Privacy</h1>
        <p className="lede" data-long="true">
          OneAway is a beta built at HackAI Toronto in December 2026. This page says what it keeps, who else handles
          it, and how to have it removed.
        </p>

        <h2>What OneAway keeps</h2>
        <ul>
          <li>
            <strong>Your account.</strong> Your email address (sign-in runs through Supabase, and OneAway never sees
            your password), the name you show, and, if you add them, a photo and phone number.
          </li>
          <li>
            <strong>Your asks.</strong> What you asked for, when and where you’d like to meet, and the thank-you you
            set aside.
          </li>
          <li>
            <strong>Friends.</strong> Who you’ve confirmed as a friend, and whether each friend may route your asks
            or mention you.
          </li>
          <li>
            <strong>Contacts a Scout shares.</strong> Name, work title, company, and the email, phone or profile link
            used to reach them. If the Scout turns on enrichment, OneAway looks up that person’s public work
            information on the web.
          </li>
          <li>
            <strong>What happens on an ask.</strong> Who was asked, who said yes, the vouch, check-in times and the
            outcome.
          </li>
        </ul>

        <h2>Who else handles it</h2>
        <ul>
          <li><strong>Supabase</strong> for sign-in.</li>
          <li>
            <strong>Stripe</strong> for cards and payouts. In this beta Stripe runs in test mode, so no real money
            moves. OneAway never sees or stores your full card number.
          </li>
          <li>
            <strong>AI model providers, through OpenRouter</strong>, receive the text of an ask and the work details
            of possible contacts, to suggest who could help and to check a vouch.
          </li>
          <li>
            <strong>Web search (Exa, Brave)</strong> receives the name and company of a contact, only when that
            contact’s Scout turned on enrichment.
          </li>
          <li><strong>Resend</strong> (email) and <strong>Twilio</strong> (text) deliver invites and check-in links.</li>
          <li><strong>Google Cloud</strong> hosts the server and its database.</li>
        </ul>
        <p>OneAway doesn’t sell your information or use it for advertising.</p>

        <h2>What other people see</h2>
        <p>
          Once a Scout vouches, the person who asked sees the Helper’s name, title and company, and sees the vouch
          itself once the Helper says yes. Nobody is shown a contact’s email, phone number or profile link.
        </p>

        <h2>Camera</h2>
        <p>The iPhone app asks for the camera only to scan a card when you add one to pay. You can type the card instead.</p>

        <h2>Opting out and deleting</h2>
        <p>
          If OneAway contacted you and you’d rather it didn’t, use the opt-out on the link in the message, or email
          us. OneAway keeps
          only a one-way hash of your email or phone so it never contacts you again. To delete your account and
          everything tied to it, email <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
        </p>

        <h2>Children</h2>
        <p>OneAway isn’t meant for anyone under 13.</p>

        <h2>Contact</h2>
        <p>
          <a href={`mailto:${CONTACT}`}>{CONTACT}</a>. See also <Link href="/support">Support</Link>.
        </p>
        <p className="fine">Last updated December 6, 2026.</p>
      </main>
    </>
  );
}
