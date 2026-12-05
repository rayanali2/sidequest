/**
 * Stripe.js, loaded from Stripe's own address as Stripe requires (it can't be bundled), the first time a
 * card form is opened. Only the publishable key reaches the browser, and only a test key: the backend
 * refuses to start with anything else.
 */

export type StripeError = { message?: string; type?: string; code?: string };
export type PaymentElement = { mount(target: HTMLElement): void; destroy(): void; on(event: "ready", handler: () => void): void };
export type Elements = { create(type: "payment", options?: Record<string, unknown>): PaymentElement; submit(): Promise<{ error?: StripeError }> };
export type Stripe = {
  elements(options: Record<string, unknown>): Elements;
  confirmPayment(options: Record<string, unknown>): Promise<{ error?: StripeError; paymentIntent?: { id: string; status: string } }>;
};

declare global {
  interface Window { Stripe?: (key: string) => Stripe }
}

let loading: Promise<void> | undefined;

export async function loadStripe(publishableKey: string): Promise<Stripe> {
  if (!/^pk_test_/.test(publishableKey)) throw new Error("Only a Stripe test key is accepted here.");
  loading ??= new Promise<void>((resolve, reject) => {
    if (window.Stripe) return resolve();
    const script = document.createElement("script");
    script.src = "https://js.stripe.com/v3/";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { loading = undefined; reject(new Error("Stripe couldn’t be loaded.")); };
    document.head.appendChild(script);
  });
  await loading;
  if (!window.Stripe) throw new Error("Stripe couldn’t be loaded.");
  return window.Stripe(publishableKey);
}
