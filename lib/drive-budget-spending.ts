export function driveBudgetPaymentDifference(observed: number | undefined, recorded = 0, previouslyImported = 0) {
  if (observed === undefined) return 0;
  return Math.max(0, Math.round(observed * 100) - Math.round(Math.max(recorded, previouslyImported) * 100)) / 100;
}
