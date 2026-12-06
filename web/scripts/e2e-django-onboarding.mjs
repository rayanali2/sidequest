// A Scout's setup on the Django backend, on one phone: contacts by hand, from a LinkedIn export and from
// a plain CSV, consent, public lookups, a phone number, payouts, and deleting contacts again. Real taps.
// Uses the seeded test persona Jimmy, so it needs a stack with no Supabase configured on the web.
// With Stripe on (test keys or `make fake-stripe`) it also connects payouts; without, it checks the page says so.
//
//   DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:django-onboarding
//
// It leaves the account as it found it (no contacts, consent off, no phone), so it can be run repeatedly.
import { launch, phone, stopwatch, table } from "./e2e-lib.mjs";

const origin = process.env.DJANGO_WEB_URL?.replace(/\/+$/, "");
if (!origin) {
  console.error("Set DJANGO_WEB_URL to the web origin running with ONEAWAY_BACKEND=django, for example http://192.168.1.20:3000");
  process.exit(2);
}
const clock = stopwatch();
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
};
const csv = (name, text) => ({ name, mimeType: "text/csv", buffer: Buffer.from(text) });

// LinkedIn's export starts with a note before the header row.
const linkedin = [
  "Notes:",
  '"When exporting your connection data, you may notice that some of the email addresses are missing."',
  "",
  "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  "Mina,Okafor,https://www.linkedin.com/in/mina-okafor-fictional,mina.okafor@example.com,Northlake Films (fictional),Director of Photography,01 Mar 2024",
  "Theo,Lindqvist,https://www.linkedin.com/in/theo-lindqvist-fictional,,Harbour Audio (fictional),Sound Engineer,12 Jul 2023",
].join("\n");
const plain = ["name,email,title,company", "Ines Duarte,ines.duarte@example.com,Gaffer,Lumen Labs (fictional)", ",nobody@example.com,,"].join("\n");

let browser;
let failed = null;
try {
  console.log(`stack: ${origin}`);
  browser = await launch();
  const page = await (await browser.newContext({ ...phone })).newPage();
  const state = (step) => page.locator(`section[aria-labelledby="step-${step}"] .setup-state`);

  await page.goto(origin + "/onboarding", { waitUntil: "domcontentloaded" });
  const asJimmy = page.getByRole("button", { name: /Continue as Jimmy/ });
  if (!(await asJimmy.waitFor({ timeout: 30000 }).then(() => true, () => false))) throw new Error("No test personas on this stack (is Supabase configured on the web?)");
  await asJimmy.tap();
  await state("contacts").filter({ hasText: /contact|None yet/ }).waitFor({ timeout: 30000 });
  // Contacts left by an earlier run are deleted first, through the page.
  if (await page.getByRole("button", { name: "Delete my contacts" }).count()) {
    await page.getByRole("button", { name: "Delete my contacts" }).tap();
    await page.getByRole("button", { name: "Yes, delete" }).tap();
  }
  await state("contacts").filter({ hasText: "None yet." }).waitFor({ timeout: 30000 });
  clock.lap("signed in, no contacts");

  // By hand.
  await page.getByRole("button", { name: /Add someone by hand/ }).tap();
  const add = page.getByRole("button", { name: /^Add/ }).last();
  await page.locator("#contact-name").fill("Dana Park");
  check("a contact needs a way to reach them", await add.isDisabled());
  await page.locator("#contact-reach").fill("dana.park@example.com");
  await page.locator("#contact-title").fill("Camera operator");
  await add.evaluate((el) => { el.click(); el.click(); }); // a double tap adds one
  await page.getByText("Added Dana Park.").waitFor({ timeout: 30000 });
  await state("contacts").filter({ hasText: "1 contact: 1 added by hand." }).waitFor({ timeout: 30000 });
  clock.lap("added one by hand");

  // LinkedIn's export, note lines and all. A row with no email still counts (name, company, profile link).
  await page.getByLabel("LinkedIn Connections.csv").setInputFiles(csv("Connections.csv", linkedin));
  await page.getByText(/^Added 2, updated 0/).waitFor({ timeout: 30000 });
  await state("contacts").filter({ hasText: /3 contacts: .*2 LinkedIn/ }).waitFor({ timeout: 30000 });
  await page.getByLabel("LinkedIn Connections.csv").setInputFiles(csv("Connections.csv", linkedin));
  await page.getByText(/^Added 0, updated 0, 2 already there/).waitFor({ timeout: 30000 });
  check("the same LinkedIn file twice adds nobody twice", /3 contacts/.test(await state("contacts").innerText()));
  await page.getByLabel("LinkedIn Connections.csv").setInputFiles(csv("holiday.csv", "just,some,words\n1,2,3"));
  const refused = page.locator('section[aria-labelledby="step-contacts"] p[role="status"].helper-text');
  await refused.filter({ hasNotText: /^Added/ }).waitFor({ timeout: 30000 });
  check("a file that isn't a LinkedIn export is refused with a reason", (await refused.innerText()).length > 10 && /3 contacts/.test(await state("contacts").innerText()), await refused.innerText());
  clock.lap("LinkedIn file imported");

  // A plain CSV: a row with no name is skipped and said so.
  await page.getByLabel("Contacts CSV").setInputFiles(csv("people.csv", plain));
  await page.getByText(/^Added 1, updated 0\. 1 row skipped/).waitFor({ timeout: 30000 });
  await state("contacts").filter({ hasText: /4 contacts/ }).waitFor({ timeout: 30000 });
  check("the page shows counts, never anyone's email or phone", !/@example\.com|\+?\d{7,}/.test(await page.locator("main").innerText()));
  clock.lap("CSV imported");

  // Who may ask: off until switched on; then off again.
  const routing = page.getByRole("checkbox", { name: /Let Rayan.s quests come to me/ });
  await routing.waitFor({ timeout: 30000 });
  const before = await routing.isChecked();
  if (before) await routing.uncheck();
  await state("friends").filter({ hasText: "Nobody yet." }).waitFor({ timeout: 30000 });
  await routing.check();
  await state("friends").filter({ hasText: /1 friend.s quests can come to you/ }).waitFor({ timeout: 30000 });
  await routing.uncheck();
  await state("friends").filter({ hasText: "Nobody yet." }).waitFor({ timeout: 30000 });

  // Public lookups and a phone number are kept across a reload.
  const lookups = page.getByRole("checkbox", { name: /Look up public work info/ });
  if (await lookups.isChecked()) await lookups.uncheck();
  await lookups.check();
  await page.locator("#my-phone").fill("12");
  await page.getByRole("button", { name: /Save number/ }).tap();
  const profileNote = page.locator('section[aria-labelledby="step-lookups"] p[role="status"]');
  await profileNote.waitFor({ timeout: 30000 });
  check("a bad phone number is refused with a reason", !/^Saved/.test(await profileNote.innerText()), await profileNote.innerText());
  await page.locator("#my-phone").fill("+1 416 555 0100");
  await page.getByRole("button", { name: /Save number/ }).tap();
  await page.getByText("Saved.").waitFor({ timeout: 30000 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("checkbox", { name: /Look up public work info/ }).waitFor({ timeout: 30000 });
  await state("contacts").filter({ hasText: /4 contacts/ }).waitFor({ timeout: 30000 });
  check("lookups stay switched on after a reload", await page.getByRole("checkbox", { name: /Look up public work info/ }).isChecked());
  check("the phone number is kept", /416/.test(await page.locator("#my-phone").inputValue()));
  clock.lap("consent, lookups and phone saved");

  // Payouts.
  const connected = page.getByRole("button", { name: /^Connected/ });
  const connect = page.getByRole("button", { name: /Connect Stripe|Finish connecting Stripe/ });
  await connected.or(connect).first().waitFor({ timeout: 30000 });
  if (await connected.count()) {
    console.log("SKIP  connecting payouts (this persona is already connected)");
  } else {
    await connect.tap();
    const outcome = await Promise.race([
      page.waitForURL(/\/stripe\/return\?state=done/, { timeout: 30000 }).then(() => "returned"),
      page.locator('section[aria-labelledby="step-payouts"] p[role="alert"]').waitFor({ timeout: 30000 }).then(() => "said no"),
    ]);
    if (outcome === "returned") {
      await page.getByRole("link", { name: /Back to your setup/ }).tap();
      await state("payouts").filter({ hasText: "Stripe is connected." }).waitFor({ timeout: 30000 });
      check("payouts connected after Stripe's onboarding", (await connected.count()) === 1);
      clock.lap("payouts connected");
    } else {
      const why = await page.locator('section[aria-labelledby="step-payouts"] p[role="alert"]').innerText();
      check("with Stripe off, the page says there is nothing to connect yet", /Stripe isn.t set up here/.test(why), why);
    }
  }

  // Delete my contacts: two taps, everything gone.
  await page.getByRole("button", { name: "Delete my contacts" }).tap();
  check("deleting asks first", /4 contacts/.test(await state("contacts").innerText()));
  await page.getByRole("button", { name: "Yes, delete" }).tap();
  await page.getByText("Deleted 4 contacts. Nothing is kept.").waitFor({ timeout: 30000 });
  await state("contacts").filter({ hasText: "None yet." }).waitFor({ timeout: 30000 });
  clock.lap("contacts deleted");

  // Leave the account as it was.
  await page.getByRole("checkbox", { name: /Look up public work info/ }).uncheck();
  await page.locator("#my-phone").fill("");
  await page.getByRole("button", { name: /Save number/ }).tap();
  await page.getByText("Removed.").waitFor({ timeout: 30000 });
  if (before) await page.getByRole("checkbox", { name: /Let Rayan.s quests come to me/ }).check();

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nONBOARDING RUN PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\ntimings so far:\n" + table(clock.laps));
  console.error("\nONBOARDING RUN FAIL:", error.message);
} finally {
  await browser?.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
