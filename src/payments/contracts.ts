export type PaymentState = "pending" | "requires_action" | "succeeded" | "failed";

export interface CreatePaymentInput {
  orderId: string;
  amount: number;
  currency: string;
  customerTelegramId: string;
  returnUrl?: string;
}

export interface PaymentIntent {
  provider: string;
  externalId: string;
  status: "pending" | "requires_action";
  checkoutUrl?: string;
  instructions?: string;
}

export interface VerifiedPaymentEvent {
  provider: string;
  eventId: string;
  externalId: string;
  orderId: string;
  status: "succeeded" | "failed";
}

export interface PaymentAdapter {
  readonly provider: string;
  createPayment(input: CreatePaymentInput): Promise<PaymentIntent>;
  verifyWebhook(request: Request): Promise<VerifiedPaymentEvent | null>;
}
