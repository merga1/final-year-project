/**
 * IWA-aligned Non-Revenue Water water-balance helpers.
 * Keep in sync with admin-dashboard/lib/nrw-formula.ts (identical formulas).
 */

export interface WaterBalanceInput {
  systemInputLiters: number;
  billedAuthorizedLiters: number;
  unbilledAuthorizedLiters: number;
  /** Estimated physical losses (e.g. from leak reports). Capped to remaining losses. */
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

export function periodBounds(periodType: 'monthly' | 'yearly', periodKey: string): {
  start: Date;
  end: Date;
} {
  if (periodType === 'yearly') {
    const year = Number(periodKey);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new Error('yearly periodKey must be YYYY');
    }
    return {
      start: new Date(Date.UTC(year, 0, 1, 0, 0, 0)),
      end: new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0)),
    };
  }
  const m = /^(\d{4})-(\d{2})$/.exec(periodKey);
  if (!m) throw new Error('monthly periodKey must be YYYY-MM');
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (month < 1 || month > 12) throw new Error('invalid month in periodKey');
  return {
    start: new Date(Date.UTC(year, month - 1, 1, 0, 0, 0)),
    end: new Date(Date.UTC(year, month, 1, 0, 0, 0)),
  };
}

export function hoursBetween(start: Date, end: Date): number {
  return Math.max(0, (end.getTime() - start.getTime()) / 3_600_000);
}
