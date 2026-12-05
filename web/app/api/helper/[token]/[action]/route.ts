import { forward, linkToken } from "@/lib/django/links";

// Accept (`{"qualified": true, "available": true}`), decline, opt-out, check in (`{"pin": "123456"}`) and
// confirm (`{"done": true}`): the Helper link API in contract/openapi.yaml. The signed token is the credential.
// Claim (after the quest is done): POST starts Stripe's hosted onboarding (test mode) and returns its link;
// GET reads the share back and sends it once the Helper's account is ready.
const actions = new Set(["accept", "decline", "opt-out", "checkin", "confirm", "claim"]);

export async function GET(request: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  if (!linkToken.test(token) || action !== "claim") return new Response(null, { status: 400 });
  return forward(request, "/api/helper/" + encodeURIComponent(token) + "/claim", "GET");
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  if (!linkToken.test(token) || !actions.has(action)) return new Response(null, { status: 400 });
  return forward(request, "/api/helper/" + encodeURIComponent(token) + "/" + action, "POST");
}
