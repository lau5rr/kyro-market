export interface DeliveryQuoteInput {
  storeId: string;
  destination: string;
  weightGrams: number;
  declaredValue: number;
  currency: string;
}

export interface DeliveryQuote {
  provider: string;
  serviceCode: string;
  amount: number;
  currency: string;
  estimatedDays?: number;
}

export interface CreateShipmentInput {
  orderId: string;
  destination: string;
  recipientName: string;
  recipientPhone: string;
  items: Array<{ title: string; quantity: number; weightGrams?: number }>;
}

export interface Shipment {
  provider: string;
  trackingNumber: string;
  trackingUrl?: string;
  status: "created" | "in_transit" | "delivered" | "failed";
}

export interface DeliveryAdapter {
  readonly provider: string;
  quote(input: DeliveryQuoteInput): Promise<DeliveryQuote>;
  createShipment(input: CreateShipmentInput): Promise<Shipment>;
  track(trackingNumber: string): Promise<Shipment>;
}
