import { formatMoney, splitCents } from "./money.js";
import type { Person, QuestRow } from "./types.js";

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function invitePage(quest: QuestRow, token: string, helper: Person | null, summary: string): string {
  const split = splitCents(quest.reward_cents);
  const helperPay = formatMoney(split.helper_cents, quest.currency);
  const scoutPay = formatMoney(split.scout_cents, quest.currency);
  const who = helper ? esc(helper.name) : "you";
  let action = "";
  if (quest.status === "NOMINATED") {
    action = `<form method="post" action="/invite/${esc(token)}/accept"><button type="submit">Accept this quest</button></form>`;
  } else if (quest.status === "ACCEPTED") {
    action = `<p>You are locked in as the helper. At the meetup, enter the PIN the requester reads out.</p>
      <form method="post" action="/invite/${esc(token)}/checkin">
        <label>PIN <input name="pin" inputmode="numeric" pattern="[0-9]{6}" required></label>
        <button type="submit">Check in</button>
      </form>`;
  } else if (quest.status === "COMPLETED" || quest.status === "CHECKED_IN") {
    action = `<p>Checked in. Simulated pay is ${esc(helperPay)} for the helper and ${esc(scoutPay)} for the scout.</p>`;
  } else if (quest.status === "EXPIRED") {
    action = "<p>This invite has expired.</p>";
  } else if (quest.status === "CANCELLED") {
    action = "<p>This quest was cancelled.</p>";
  } else {
    action = `<p>This quest is ${esc(quest.status)}.</p>`;
  }
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OneAway</title>
<body>
<main>
  <p>OneAway</p>
  <p>You're closer than you think.</p>
  <h1>${esc(summary)}</h1>
  <p>${esc(quest.place)} · ${esc(quest.time_window)}</p>
  <p>For ${who}. Simulated reward ${esc(helperPay)} helper / ${esc(scoutPay)} scout. No card is charged.</p>
  ${action}
</main>
</body>
</html>`;
}
