// Boots the same local stack the real-run rehearsal uses and keeps it up, so a person (or another script) can use it:
// Django with the seeded test people, a sink for Resend and Twilio, a stand-in for Stripe, and the web build.
//
//   node scripts/real-run-stack.mjs        (or `make real-stack`; needs `npm ci` in web/, `uv sync` in backend/, Python 3)
//
// It prints the web origin and the sink's outbox URL, then waits. Ctrl-C stops everything and removes its scratch database.
// Open the sink's /outbox to read every text and email the stack "sent". Nothing is delivered anywhere.
import { bootRealStack } from "./real-run-lib.mjs";

const stack = await bootRealStack();
console.log(`web      ${stack.webOrigin}`);
console.log(`outbox   ${stack.sink}/outbox   (every text and email the stack sent)`);
console.log(`backend  ${stack.backend}`);
console.log(`iOS app  make ios-run API=${stack.backend}   (in another terminal: the Requester's app, signed in as Rayan)`);
console.log("sign in with the test people on /onboarding and /friends. See DEMO.md. Ctrl-C to stop.");
const stop = () => { stack.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
