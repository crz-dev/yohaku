import { deletion } from "./decisions.js";

export function closeAccount(rows: Map<string, string>, user: string): void {
  if (deletion === "erase") rows.delete(user);
}

/** @settled */
export function invoiceTotal(prices: readonly number[]): number {
  return prices.reduce((sum, price) => sum + price, 0);
}
