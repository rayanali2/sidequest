// The stage demo's iOS app, tapped in a simulator: a stage stack (127.0.0.1, TEST_MODE_LABELS=off, local Stripe
// stand-in, no model), the app built against it with the labels off, then OneAwayUITests/StageTests only.
//
//   make ios-ui-stage            (SIM="iPhone 17" by default, so it never takes over the presenter's iPhone 17e)
import { spawnSync } from "node:child_process";
import path from "node:path";
import { bootRealStack, repoRoot } from "./real-run-lib.mjs";

const sim = process.argv[2] || "iPhone 17";
const stack = await bootRealStack({ host: "127.0.0.1", labels: false, liveAI: false });
let status = 1;
try {
  const run = spawnSync("xcodebuild", [
    "test", "-project", path.join(repoRoot, "ios", "OneAway.xcodeproj"), "-scheme", "OneAway",
    "-destination", `platform=iOS Simulator,name=${sim}`, "-only-testing:OneAwayUITests/StageTests",
    "CODE_SIGNING_ALLOWED=NO", `API_BASE_URL=${stack.backend}`, "SUPABASE_URL=", "SUPABASE_ANON_KEY=", "TEST_MODE_LABELS=off",
  ], {
    env: { ...process.env, TEST_RUNNER_STAGE: "1", TEST_RUNNER_API_BASE_URL: stack.backend },
    encoding: "utf8",
    maxBuffer: 256 << 20,
  });
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  for (const line of out.split("\n")) {
    if (/Test Case|error:|TEST (SUCCEEDED|FAILED)|skipped|XCTAssert|failed/.test(line)) console.log(line);
  }
  status = run.status ?? 1;
} finally {
  stack.close();
}
process.exit(status);
