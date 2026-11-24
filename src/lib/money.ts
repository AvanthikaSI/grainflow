export function paisaFromRupees(value: number) {
  if (!Number.isFinite(value) || value < 0) throw new Error("Rupee value must be non-negative");
  return Math.round(value * 100);
}

export function rupeesFromPaisa(value: number) {
  return value / 100;
}

export function formatPaisa(value: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(rupeesFromPaisa(value));
}

export function formatCount(value: number) {
  return new Intl.NumberFormat("en-IN").format(value);
}
