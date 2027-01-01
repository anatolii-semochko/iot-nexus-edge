/**
 * The highest charge the whole array reaches: each unit up to its own `socMaxPct` (an aged one is kept lower), never over
 * the plant's; weighted by capacity. The field's dispatch and the Energy Ledger's plan count with the same number.
 */
export function arraySocMaxPct(units: { capacityKwh: number; socMaxPct?: number }[], plantMaxPct: number): number {
  const capacity = units.reduce((a, b) => a + b.capacityKwh, 0);
  if (!(capacity > 0)) return plantMaxPct;
  return units.reduce((a, b) => a + unitSocMaxPct(b, plantMaxPct) * b.capacityKwh, 0) / capacity;
}

export const unitSocMaxPct = (b: { socMaxPct?: number }, plantMaxPct: number): number => Math.min(plantMaxPct, b.socMaxPct ?? plantMaxPct);
