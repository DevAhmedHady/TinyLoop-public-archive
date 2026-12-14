export function invoiceTotal(net: number): number {
  const tax = Math.round(net * 0.14 * 100) / 100;
  return net + tax;
}
