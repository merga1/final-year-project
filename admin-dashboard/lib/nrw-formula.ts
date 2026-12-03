/**
 * IWA-aligned Non-Revenue Water water-balance helpers.
 * Keep in sync with backend/src/nrw/nrw-formula.ts (identical formulas).
 */

export interface WaterBalanceInput {
  systemInputLiters: number;
  billedAuthorizedLiters: number;
  unbilledAuthorizedLiters: number;
  physicalLossesEstimateLiters: number;
}

export interface WaterBalanceResult {
  systemInputLiters: number;
  billedAuthorizedLiters: number;
  unbilledAuthorizedLiters: number;
  authorizedConsumptionLiters: number;
  apparentLossesLiters: number;
  physicalLossesLiters: number;
  waterLossesLiters: number;
  nrwLiters: number;
  nrwPercentage: number;
}

function nonNeg(n: number): number {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return 0;
  return v;
}

/** Core IWA water-balance calculation used by backend + admin UI. */
export function calculateWaterBalance(input: WaterBalanceInput): WaterBalanceResult {
  const systemInputLiters = nonNeg(input.systemInputLiters);
  const billedAuthorizedLiters = nonNeg(input.billedAuthorizedLiters);
  const unbilledAuthorizedLiters = nonNeg(input.unbilledAuthorizedLiters);
  const physicalEstimate = nonNeg(input.physicalLossesEstimateLiters);

  const authorizedConsumptionLiters = billedAuthorizedLiters + unbilledAuthorizedLiters;
  const nrwLiters = Math.max(0, systemInputLiters - billedAuthorizedLiters);
  const waterLossesLiters = Math.max(0, systemInputLiters - authorizedConsumptionLiters);
  const physicalLossesLiters = Math.min(physicalEstimate, waterLossesLiters);
  const apparentLossesLiters = Math.max(0, waterLossesLiters - physicalLossesLiters);
  const nrwPercentage =
    systemInputLiters > 0 ? Math.round((nrwLiters / systemInputLiters) * 10000) / 100 : 0;

  return {
    systemInputLiters,
    billedAuthorizedLiters,
    unbilledAuthorizedLiters,
    authorizedConsumptionLiters,
    apparentLossesLiters,
    physicalLossesLiters,
    waterLossesLiters,
    nrwLiters,
    nrwPercentage,
  };
}
