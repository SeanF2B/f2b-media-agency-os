// Stripe Connect return address (public: Stripe sends the browser here after the business approves).
import { finishStripeConnect } from "@/lib/scheduling/stripe-connect";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return finishStripeConnect(request);
}
