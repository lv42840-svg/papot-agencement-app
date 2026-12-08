export const MAX_HOURS_HUNDREDTHS = 100_000;
export const MAX_HOURLY_RATE_CENTS = 1_000_000;

export function parsePositiveHundredths(input: string, maximum: number): number | null {
  const match = input.trim().match(/^([0-9]+)(?:[,.]([0-9]{1,2}))?$/);
  if (!match) return null;
  const quantity = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(quantity) && quantity > 0 && quantity <= maximum ? quantity : null;
}

export function hourlyAmountCents(hoursHundredths: number, rateCents: number): number {
  return Math.round((hoursHundredths * rateCents) / 100);
}
