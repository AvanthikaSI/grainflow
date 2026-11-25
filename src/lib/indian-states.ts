export type IndianState = {
  code: string;
  name: string;
  current: boolean;
};

export const indianStates: IndianState[] = [
  { code: "01", name: "Jammu and Kashmir", current: true },
  { code: "02", name: "Himachal Pradesh", current: true },
  { code: "03", name: "Punjab", current: true },
  { code: "04", name: "Chandigarh", current: true },
  { code: "05", name: "Uttarakhand", current: true },
  { code: "06", name: "Haryana", current: true },
  { code: "07", name: "Delhi", current: true },
  { code: "08", name: "Rajasthan", current: true },
  { code: "09", name: "Uttar Pradesh", current: true },
  { code: "10", name: "Bihar", current: true },
  { code: "11", name: "Sikkim", current: true },
  { code: "12", name: "Arunachal Pradesh", current: true },
  { code: "13", name: "Nagaland", current: true },
  { code: "14", name: "Manipur", current: true },
  { code: "15", name: "Mizoram", current: true },
  { code: "16", name: "Tripura", current: true },
  { code: "17", name: "Meghalaya", current: true },
  { code: "18", name: "Assam", current: true },
  { code: "19", name: "West Bengal", current: true },
  { code: "20", name: "Jharkhand", current: true },
  { code: "21", name: "Odisha", current: true },
  { code: "22", name: "Chhattisgarh", current: true },
  { code: "23", name: "Madhya Pradesh", current: true },
  { code: "24", name: "Gujarat", current: true },
  { code: "25", name: "Daman and Diu (legacy)", current: false },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu", current: true },
  { code: "27", name: "Maharashtra", current: true },
  { code: "28", name: "Andhra Pradesh (legacy)", current: false },
  { code: "29", name: "Karnataka", current: true },
  { code: "30", name: "Goa", current: true },
  { code: "31", name: "Lakshadweep", current: true },
  { code: "32", name: "Kerala", current: true },
  { code: "33", name: "Tamil Nadu", current: true },
  { code: "34", name: "Puducherry", current: true },
  { code: "35", name: "Andaman and Nicobar Islands", current: true },
  { code: "36", name: "Telangana", current: true },
  { code: "37", name: "Andhra Pradesh", current: true },
  { code: "38", name: "Ladakh", current: true },
];

export const indianStateNames = indianStates.filter((state) => state.current).map((state) => state.name);

export const stateNamesByCode = new Map(indianStates.map((state) => [state.code, state.name.replace(" (legacy)", "")]));

export const stateCodesByName = new Map(indianStates.map((state) => [state.name.replace(" (legacy)", ""), state.code]));

export function stateForGstin(gstin: string) {
  return stateNamesByCode.get(gstin.slice(0, 2)) ?? null;
}

export function isIndianState(value: unknown): value is string {
  return typeof value === "string" && indianStateNames.includes(value);
}
