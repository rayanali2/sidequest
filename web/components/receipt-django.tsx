import Link from "next/link";
import { ArrowRight } from "@/components/icons";
import { Route } from "@/components/route";
import { StandIn } from "@/components/stand-in";
import { TestMoney } from "@/components/test-money";
import type { DjangoReceipt } from "@/lib/django/receipt";
import { elapsed } from "@/lib/quest";

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const cash = (cents: number, currency: string) => new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);
const clock = (value?: string | null) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" }) : "";
};

/**
 * The receipt for a Django quest, from the backend's own record (GET /api/quests/{id}/receipt).
 * Nothing here is assumed: a step an AI stand-in answered carries the AI mark, a share that was not
 * given says so, every amount says it is test money, and an unfinished quest shows where it stands.
 */
export function DjangoReceiptView({ receipt }: { receipt: DjangoReceipt }) {
  const { path, outcome, reward, evidence, vouch } = receipt;
  const requester = typeof path.requester.display_name === "string" ? path.requester.display_name : "The Requester";
  const scout = path.scout;
  const helper = path.helper;
  const done = outcome.status === "COMPLETED";
  const title = done ? "One hop away." : outcome.status === "CANCELLED" ? "Cancelled." : outcome.status === "EXPIRED" ? "Expired." : "In progress.";
  const share = (role: string) => reward.shares.find((row) => row.role === role);
  // A finished quest leads with how long it took, and says "One hop away." under it.
  const seconds = done && outcome.seconds_to_end != null && outcome.seconds_to_end > 0 ? Math.round(outcome.seconds_to_end) : 0;

  return (
    <article className="stub" aria-labelledby="receipt-title">
      <Route
        label="The route"
        stops={[
          { name: requester, label: first(requester), reached: true },
          { name: scout?.display_name ?? "", label: scout ? first(scout.display_name) : "Scout", reached: Boolean(scout), note: scout?.by_stand_in ? <StandIn /> : undefined },
          { name: helper?.display_name ?? "", label: helper ? first(helper.display_name) : "Helper", reached: Boolean(helper?.accepted), note: helper?.by_stand_in ? <StandIn /> : undefined },
        ]}
      />
      <h1 className="display stub-title" id="receipt-title">
        {seconds ? <>{elapsed(seconds)}<span className="stub-sub">{title}</span></> : title}
      </h1>
      <p className="receipt-ask">{receipt.ask}</p>
      <p className="lede">{receipt.summary.text}</p>
      {vouch && <blockquote className="vouch">“{vouch.text.replace(/^["“]|["”]$/g, "")}”{vouch.by_stand_in && <> <StandIn /></>}</blockquote>}

      <dl className="stub-detail">
        {helper && (
          <div>
            <dt><b>{helper.display_name}</b>{[helper.title, helper.company].filter(Boolean).join(" · ") || "Helper"}</dt>
            <dd>{amount(share("HELPER"), helper.accepted ? "" : "Asked")}</dd>
          </div>
        )}
        {scout && (
          <div>
            <dt><b>{scout.display_name}</b>Scout</dt>
            <dd>{amount(share("SCOUT"), "")}</dd>
          </div>
        )}
        {reward.type === "CASH" ? (
          <div className="receipt-total"><dt>Total reward</dt><dd>{cash(reward.total_cents, reward.currency)} {reward.currency}<TestMoney /></dd></div>
        ) : (
          <div className="receipt-total"><dt>Reward</dt><dd>{reward.label}</dd></div>
        )}
      </dl>

      <dl className="receipt-proof">
        {path.note && <div><dt>Route</dt><dd>{path.note}</dd></div>}
        {helper?.choice_label && <div><dt>Helper</dt><dd>{helper.choice_label}</dd></div>}
        {(scout?.stand_in_answered_first || helper?.stand_in_answered_first) && (
          <div><dt>AI stand-in</dt><dd>Answered first; then {[scout?.stand_in_answered_first && "the Scout", helper?.stand_in_answered_first && "the Helper"].filter(Boolean).join(" and ")} answered in person</dd></div>
        )}
        {evidence.checked_in_at && <div><dt>Checked in{evidence.checkin_method ? ` (${evidence.checkin_method})` : ""}</dt><dd>{clock(evidence.checked_in_at)}</dd></div>}
        {evidence.requester_confirmed_at && <div><dt>{first(requester)} confirmed</dt><dd>{clock(evidence.requester_confirmed_at)}</dd></div>}
        {evidence.helper_confirmed_at && <div><dt>{helper ? first(helper.display_name) : "Helper"} confirmed</dt><dd>{clock(evidence.helper_confirmed_at)}</dd></div>}
        {reward.shares.filter((row) => row.transfer_id).map((row) => (
          <div key={row.role}><dt>{row.role === "HELPER" ? "Helper" : "Scout"} transfer<span className="test-mode"> (Stripe test)</span></dt><dd data-id>{row.transfer_id}</dd></div>
        ))}
      </dl>

      <p className="helper-text">{reward.message}</p>
      <Link className="button quiet-button" href="/">Ask again <ArrowRight /></Link>
    </article>
  );
}

/** One person's share: the amount (always marked as test money), or why none was given. */
function amount(row: DjangoReceipt["reward"]["shares"][number] | undefined, fallback: string) {
  if (!row) return fallback;
  if (row.status === "WITHHELD") return <>Not given <StandIn /></>;
  const state = row.status === "UNCLAIMED" ? " · unclaimed" : row.status === "FAILED" ? " · retrying" : row.status === "REVERSED" ? " · reversed" : "";
  return <>{cash(row.amount_cents, row.currency)}{state}<TestMoney /></>;
}
