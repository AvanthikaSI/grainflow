export type VarianceLine = {
  itemId: string;
  label?: string;
  plannedQtyBase: number;
  actualQtyBase: number;
};

export type VarianceResult = {
  yieldVariancePct: number;
  yieldFlagged: boolean;
  lines: Array<VarianceLine & { variancePct: number; flagged: boolean; flagReason?: string }>;
  flags: string[];
};

export function variancePct(actual: number, planned: number) {
  if (planned <= 0) throw new Error("Planned quantity must be greater than zero");
  return ((actual - planned) / planned) * 100;
}

export function computeRunVariance(input: {
  plannedOutputQty: number;
  actualOutputQty: number;
  lines: VarianceLine[];
  tolerancePct?: number;
}): VarianceResult {
  const tolerance = input.tolerancePct ?? 3;
  const yieldValue = variancePct(input.actualOutputQty, input.plannedOutputQty);
  const flags: string[] = [];

  if (Math.abs(yieldValue) > tolerance) {
    flags.push(`yield ${formatVariance(yieldValue)}`);
  }

  const lines = input.lines.map((line) => {
    const value = variancePct(line.actualQtyBase, line.plannedQtyBase);
    const flagged = Math.abs(value) > tolerance;
    const flagReason = flagged ? `consumption ${formatVariance(value)}` : undefined;
    if (flagged) flags.push(`${line.label ?? line.itemId}: ${flagReason}`);
    return { ...line, variancePct: value, flagged, flagReason };
  });

  return { yieldVariancePct: yieldValue, yieldFlagged: Math.abs(yieldValue) > tolerance, lines, flags };
}

function formatVariance(value: number) {
  const rounded = Math.round(value * 100) / 100;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}
