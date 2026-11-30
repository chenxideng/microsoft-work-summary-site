export interface BillingRow {
  date: string; meter: string; quantity: number; unit: string | null;
  tokenQuantity: number | null; tokenUnitSource?: string | null; cost: number; currency: string;
  resourceId?: string; resourceName?: string; subscriptionId?: string;
}
export interface BillingSeries {
  id: string; meter: string; unit: string | null; currency: string; hasTokens: boolean;
  points: { date: string; quantity: number | null; tokenQuantity: number | null; cost: number | null }[];
}
export function billingSeries(rows: BillingRow[], period: { from: string; days: number }): BillingSeries[];
