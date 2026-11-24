export const unitOptions = ["g", "kg", "ml", "L", "piece", "packet", "carton"] as const;
export type Unit = (typeof unitOptions)[number];

export type UnitDefinition = {
  baseUnit: "g" | "ml" | "piece" | "packet";
  cartonSize?: number;
};

export function getConversionFactor(unit: Unit, definition: UnitDefinition) {
  if (unit === "carton") {
    if (!definition.cartonSize || definition.cartonSize < 1) {
      throw new Error("A carton size is required for carton conversions");
    }
    return definition.cartonSize;
  }

  if (definition.baseUnit === "g") {
    if (unit === "g") return 1;
    if (unit === "kg") return 1000;
  }

  if (definition.baseUnit === "ml") {
    if (unit === "ml") return 1;
    if (unit === "L") return 1000;
  }

  if (definition.baseUnit === "piece" && unit === "piece") return 1;

  if (definition.baseUnit === "packet" && unit === "packet") return 1;

  throw new Error(`Cannot convert ${unit} to base unit ${definition.baseUnit}`);
}

export function convertToBaseUnit(quantity: number, unit: Unit, definition: UnitDefinition) {
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error("Quantity must be a non-negative finite number");
  }
  const result = quantity * getConversionFactor(unit, definition);
  if (!Number.isInteger(result)) {
    throw new Error("Quantity must resolve to a whole number of base units");
  }
  return result;
}

export function convertFromBaseUnit(qtyBase: number, unit: Unit, definition: UnitDefinition) {
  if (!Number.isFinite(qtyBase) || qtyBase < 0) {
    throw new Error("Base quantity must be a non-negative finite number");
  }
  return qtyBase / getConversionFactor(unit, definition);
}

export function formatQuantity(qtyBase: number, definition: UnitDefinition, displayUnit?: Unit) {
  const unit = displayUnit ?? definition.baseUnit;
  const value = convertFromBaseUnit(qtyBase, unit, definition);
  return `${Number.isInteger(value) ? value : Number(value.toFixed(3))} ${unit}`;
}
