// Stripe's own card form on the hold panel, against the real Stripe sandbox (it can't run on the local fake:
// the form is Stripe's). Three test cards, each on a new quest: one that holds, one that is declined, and
// one that asks for the bank's check (3-D Secure), which the test completes on Stripe's test page.
// Needs a backend with a Stripe test key and publishable key (from .env), STRIPE_DEMO_CARD empty, and the
// web on Django:   DJANGO_WEB_URL=http://LAN_IP:3000 npm run e2e:card-form
import { laptop, launch, stopwatch, table } from "./e2e-lib.mjs";

const origin = process.env.DJANGO_WEB_URL?.replace(/\/+$/, "");
if (!origin) {
  console.error("Set DJANGO_WEB_URL to the web origin running with ONEAWAY_BACKEND=django");
  process.exit(2);
}
const clock = stopwatch();
const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`);
  if (!ok) throw new Error(`check failed: ${name} ${detail}`);
};

async function tryCard(browser, number) {
  const page = await (await browser.newContext(laptop)).newPage();
  await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
  await page.locator("#ask").fill("Need a camera operator for Saturday");
  await page.getByRole("button", { name: "Start" }).click();
  const panel = page.locator('aside[aria-label="Hold the reward"]');
  if (!(await panel.waitFor({ timeout: 60000 }).then(() => true, () => false))) throw new Error("No hold panel: is Stripe on and STRIPE_DEMO_CARD empty?");
  await panel.getByRole("button", { name: "Enter a card" }).click();
  const form = page.frameLocator(".card-element iframe").first();
  await form.locator('input[name="number"]').waitFor({ timeout: 30000 });
  check("only Stripe's form is on screen, no second primary button", (await panel.getByRole("button", { name: "Hold the reward" }).count()) === 0);
  await form.locator('input[name="number"]').fill(number);
  await form.locator('input[name="expiry"]').fill("12 / 34");
  await form.locator('input[name="cvc"]').fill("123");
  const postal = form.locator('input[name="postalCode"]');
  if (await postal.count()) await postal.fill("M5V 2T6");
  await panel.getByRole("button", { name: /^Hold \$/ }).click();
  return { page, panel };
}

const running = (page) => page.locator('aside[aria-label="Scout link"] a.handoff-link').waitFor({ timeout: 60000 });

let browser;
let failed = null;
try {
  console.log(`stack: ${origin}`);
  browser = await launch();

  {
    const { page } = await tryCard(browser, "4242424242424242");
    await running(page);
    check("4242: the reward is held and the quest starts", true);
    clock.lap("held with 4242");
    await page.close();
  }
  {
    const { page, panel } = await tryCard(browser, "4000000000009995");
    const alert = panel.getByRole("alert");
    await alert.waitFor({ timeout: 60000 });
    const said = await alert.innerText();
    check("9995: declined, says why, holds nothing", /insufficient funds/i.test(said) && /Nothing was held/.test(said), said);
    check("9995: nobody is asked", (await page.locator('aside[aria-label="Scout link"]').count()) === 0);
    clock.lap("declined 9995");
    await page.close();
  }
  {
    const { page } = await tryCard(browser, "4000002500003155");
    let completed = false;
    for (let i = 0; i < 30 && !completed; i++) {
      await page.waitForTimeout(1000);
      for (const frame of page.frames()) {
        if (!/stripe\.com/.test(frame.url())) continue;
        const button = frame.getByRole("button", { name: /^complete$/i });
        if (await button.count().catch(() => 0)) {
          // Stripe's test page draws the button before it is wired up; a click right away is lost.
          await page.waitForTimeout(1500);
          await button.first().click();
          completed = true;
          break;
        }
      }
    }
    check("3155: Stripe's bank check opens over the page", completed);
    await running(page);
    check("3155: after the check the reward is held and the quest starts", true);
    clock.lap("held with 3155 after 3-D Secure");
  }

  console.log("\ntimings:\n" + table(clock.laps));
  console.log(`\nCARD FORM PASS: ${checks.length} checks, ${(clock.total() / 1000).toFixed(1)} s`);
} catch (error) {
  failed = error;
  console.error("\nCARD FORM FAIL:", error.message);
} finally {
  await browser?.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
