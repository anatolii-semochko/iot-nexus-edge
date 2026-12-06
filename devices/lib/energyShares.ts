/**
 * Self-sufficiency - the share of the consumption the own generation (PV,
 * wind) covered, directly or through the batteries: what of it stayed on
 * the site (not exported, not curtailed) over what was consumed, %.
 * Not `1 - import / load`: the import also charges the batteries from the
 * grid (cheap night hours), so on a day of grid charging it exceeds the
 * consumption and that formula fell to 0 % whatever the sun gave.
 * Battery losses are not counted. null - nothing consumed.
 */
export function selfSufficiencyPct(d: { loadKwh: number; pvKwh: number; windKwh: number; exportKwh: number; curtailedKwh: number }): number | null {
  if (!(d.loadKwh > 0)) return null;
  const ownUsedKwh = d.pvKwh + d.windKwh - d.exportKwh - d.curtailedKwh;
  return Math.max(0, Math.min(100, (ownUsedKwh / d.loadKwh) * 100));
}
