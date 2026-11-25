export function getFinancialYearKey(date: Date = new Date()) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const startYear = month >= 3 ? year : year - 1;
  const endYear = (startYear + 1) % 100;
  return `${startYear}-${String(endYear).padStart(2, "0")}`;
}

export function formatInvoiceNumber(sequence: number, financialYearKey: string) {
  return `INV/${financialYearKey}/${String(sequence).padStart(4, "0")}`;
}

export function formatCreditNoteNumber(sequence: number, financialYearKey: string) {
  return `CN/${financialYearKey}/${String(sequence).padStart(4, "0")}`;
}

export async function nextSequence(counterId: string, session?: unknown) {
  const Counter = (await import("@/src/models")).Counter;
  const filter = { _id: counterId };
  const update = { $inc: { seq: 1 } };
  const options: Record<string, unknown> = { returnDocument: "after", upsert: true };
  if (session) options.session = session;
  const counter = await Counter.findOneAndUpdate(filter, update, options);
  return counter?.seq ?? 1;
}
