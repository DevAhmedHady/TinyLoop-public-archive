export function reportLine(label: string, net: number): string {
  const tax = Math.round(net * 0.14 * 100) / 100;
  return `${label}: net ${net}, tax ${tax}`;
}
