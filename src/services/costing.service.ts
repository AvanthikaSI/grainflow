import { ClientSession, Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { calculateCostPerPacket, calculateMarginPaisa } from "@/src/lib/costing";
import { connectDB } from "@/src/lib/db";
import { formatRangeLabel } from "@/src/lib/report-dates";
import type { ReportPayload, ReportSection } from "@/src/lib/reports";
import { withTransaction } from "@/src/lib/transactions";
import { Overhead, ProductionRun } from "@/src/models";

export const overheadTypes = ["labour", "power", "gas", "other"] as const;
export type OverheadType = (typeof overheadTypes)[number];

type OverheadPatch = {
  type?: OverheadType;
  amountPaisa?: number;
  period?: string;
  productionRunId?: string | null;
};

type CostingRun = {
  _id: Types.ObjectId;
  productId: Types.ObjectId | { _id?: Types.ObjectId; name?: string; sku?: string; sellingPricePaisa?: number } | null;
  runDate: Date;
  plannedOutputQty: number;
  actualOutputQty: number;
  yieldVariancePct?: number;
  materialCostPaisa?: number;
  overheadPaisa?: number;
  costPerPacketPaisa?: number;
  issuedLines?: Array<{ itemKind?: string; costPaisa?: number }>;
};

type OverheadRow = { productionRunId?: Types.ObjectId; type?: string; amountPaisa?: number };

function objectId(value: string) {
  if (!Types.ObjectId.isValid(value)) throw new AppError(400, `Invalid identifier: ${value}`);
  return new Types.ObjectId(value);
}

function refId(value: unknown) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value instanceof Types.ObjectId) return value.toString();
  if (typeof value === "object") {
    const _id = (value as { _id?: unknown })._id;
    return _id ? String(_id) : "";
  }
  return String(value);
}

function marginPercent(sellingPricePaisa: number, marginPaisa: number) {
  if (sellingPricePaisa <= 0) return 0;
  return Math.round((marginPaisa / sellingPricePaisa) * 10000) / 100;
}

async function recalculateRunCost(runId: string, session: ClientSession) {
  const run = await ProductionRun.findById(objectId(runId)).session(session);
  if (!run) throw new AppError(404, "Production run not found");
  const overheads = await Overhead.find({ productionRunId: run._id }).session(session).select("amountPaisa").lean();
  const overheadPaisa = overheads.reduce((total, row) => total + Number(row.amountPaisa ?? 0), 0);
  const outputQty = Number(run.actualOutputQty ?? 0);
  const costPerPacketPaisa = outputQty > 0
    ? calculateCostPerPacket(Number(run.materialCostPaisa ?? 0), overheadPaisa, outputQty)
    : 0;
  run.overheadPaisa = overheadPaisa;
  run.costPerPacketPaisa = costPerPacketPaisa;
  await run.save({ session });
  return { overheadPaisa, costPerPacketPaisa };
}

export async function createOverhead(input: OverheadPatch & { createdBy?: string }, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    if (!input.type || !overheadTypes.includes(input.type)) throw new AppError(400, "Overhead type is required");
    if (!Number.isInteger(input.amountPaisa) || (input.amountPaisa ?? -1) < 0) {
      throw new AppError(400, "Overhead amount must be a non-negative whole number of paisa");
    }

    let runId: Types.ObjectId | undefined;
    if (input.productionRunId) {
      const run = await ProductionRun.findById(objectId(input.productionRunId)).session(session);
      if (!run) throw new AppError(404, "Production run not found");
      if (run.status === "cancelled") throw new AppError(409, "Overheads cannot be added to a cancelled run");
      runId = run._id;
    }

    const created = await Overhead.create([{
      type: input.type,
      amountPaisa: input.amountPaisa,
      period: input.period,
      productionRunId: runId,
      createdBy: actorId ? objectId(actorId) : input.createdBy ? objectId(input.createdBy) : undefined,
    }], { session });

    if (runId) await recalculateRunCost(runId.toString(), session);
    return created[0];
  });
}

export async function updateOverhead(overheadId: string, patch: OverheadPatch, actorId?: string) {
  await connectDB();

  return withTransaction(async (session) => {
    const overhead = await Overhead.findById(objectId(overheadId)).session(session);
    if (!overhead) throw new AppError(404, "Overhead not found");

    const previousRunId = overhead.productionRunId?.toString();
    let nextRunId = previousRunId;

    if ("productionRunId" in patch) {
      if (patch.productionRunId) {
        const run = await ProductionRun.findById(objectId(patch.productionRunId)).session(session);
        if (!run) throw new AppError(404, "Production run not found");
        if (run.status === "cancelled") throw new AppError(409, "Overheads cannot be allocated to a cancelled run");
        nextRunId = run._id.toString();
      } else {
        nextRunId = undefined;
      }
      overhead.productionRunId = nextRunId ? objectId(nextRunId) : undefined;
    }
    if (patch.type !== undefined) {
      if (!overheadTypes.includes(patch.type)) throw new AppError(400, "Invalid overhead type");
      overhead.type = patch.type;
    }
    if (patch.amountPaisa !== undefined) {
      if (!Number.isInteger(patch.amountPaisa) || patch.amountPaisa < 0) {
        throw new AppError(400, "Overhead amount must be a non-negative whole number of paisa");
      }
      overhead.amountPaisa = patch.amountPaisa;
    }
    if (patch.period !== undefined) overhead.period = patch.period;

    await overhead.save({ session });
    if (previousRunId) await recalculateRunCost(previousRunId, session);
    if (nextRunId && nextRunId !== previousRunId) await recalculateRunCost(nextRunId, session);

    return overhead;
  });
}

export async function getCostingReport(input: { from?: Date; to?: Date; productId?: string }) {
  await connectDB();

  const match: Record<string, unknown> = { status: "posted" };
  if (input.from || input.to) {
    match.runDate = {
      ...(input.from ? { $gte: input.from } : {}),
      ...(input.to ? { $lte: input.to } : {}),
    };
  }
  if (input.productId) match.productId = objectId(input.productId);

  const runs = await ProductionRun.find(match)
    .populate("productId", "name sku sellingPricePaisa baseUnit")
    .sort({ runDate: -1 })
    .lean() as unknown as CostingRun[];

  const runIds = runs.map((run) => run._id);
  const overheadRows = runIds.length
    ? await Overhead.find({ productionRunId: { $in: runIds } }).select("productionRunId type amountPaisa").lean() as unknown as OverheadRow[]
    : [];
  const overheadsByRun = new Map<string, OverheadRow[]>();
  for (const row of overheadRows) {
    const key = refId(row.productionRunId);
    if (!key) continue;
    const rows = overheadsByRun.get(key) ?? [];
    rows.push(row);
    overheadsByRun.set(key, rows);
  }

  const productSummaries = new Map<string, {
    productId: string;
    productName: string;
    sku: string;
    sellingPricePaisa: number;
    runCount: number;
    outputQty: number;
    rawMaterialCostPaisa: number;
    packagingCostPaisa: number;
    labourPaisa: number;
    powerPaisa: number;
    gasPaisa: number;
    otherOverheadPaisa: number;
    overheadPaisa: number;
    totalCostPaisa: number;
  }>();

  const reportRuns = runs.map((run) => {
    const product = run.productId && typeof run.productId === "object" && !(run.productId instanceof Types.ObjectId)
      ? run.productId as { name?: string; sku?: string; sellingPricePaisa?: number }
      : null;
    const productId = refId(run.productId);
    const productName = product?.name ?? "Product";
    const sellingPricePaisa = Number(product?.sellingPricePaisa ?? 0);

    let rawMaterialCostPaisa = 0;
    let packagingCostPaisa = 0;
    for (const line of run.issuedLines ?? []) {
      const cost = Number(line.costPaisa ?? 0);
      if (line.itemKind === "packaging") packagingCostPaisa += cost;
      else rawMaterialCostPaisa += cost;
    }

    const runOverheads = overheadsByRun.get(run._id.toString()) ?? [];
    const overheadBreakdown = { labourPaisa: 0, powerPaisa: 0, gasPaisa: 0, otherPaisa: 0 };
    for (const row of runOverheads) {
      const amount = Number(row.amountPaisa ?? 0);
      if (row.type === "labour") overheadBreakdown.labourPaisa += amount;
      else if (row.type === "power") overheadBreakdown.powerPaisa += amount;
      else if (row.type === "gas") overheadBreakdown.gasPaisa += amount;
      else overheadBreakdown.otherPaisa += amount;
    }
    const documentedOverheadPaisa = overheadBreakdown.labourPaisa + overheadBreakdown.powerPaisa + overheadBreakdown.gasPaisa + overheadBreakdown.otherPaisa;
    const overheadPaisa = runOverheads.length ? documentedOverheadPaisa : Number(run.overheadPaisa ?? 0);
    if (!runOverheads.length) overheadBreakdown.otherPaisa = overheadPaisa;

    const totalCostPaisa = rawMaterialCostPaisa + packagingCostPaisa + overheadPaisa;
    const outputQty = Number(run.actualOutputQty ?? 0);
    const storedCostPerPacketPaisa = Number(run.costPerPacketPaisa ?? 0);
    const costPerPacketPaisa = storedCostPerPacketPaisa > 0 || totalCostPaisa === 0
      ? storedCostPerPacketPaisa
      : outputQty > 0 ? Math.round(totalCostPaisa / outputQty) : 0;
    const marginPaisa = calculateMarginPaisa(sellingPricePaisa, costPerPacketPaisa);

    const summaryKey = productId || productName;
    const summary = productSummaries.get(summaryKey) ?? {
      productId,
      productName,
      sku: product?.sku ?? "",
      sellingPricePaisa,
      runCount: 0,
      outputQty: 0,
      rawMaterialCostPaisa: 0,
      packagingCostPaisa: 0,
      labourPaisa: 0,
      powerPaisa: 0,
      gasPaisa: 0,
      otherOverheadPaisa: 0,
      overheadPaisa: 0,
      totalCostPaisa: 0,
    };
    summary.runCount += 1;
    summary.outputQty += outputQty;
    summary.rawMaterialCostPaisa += rawMaterialCostPaisa;
    summary.packagingCostPaisa += packagingCostPaisa;
    summary.labourPaisa += overheadBreakdown.labourPaisa;
    summary.powerPaisa += overheadBreakdown.powerPaisa;
    summary.gasPaisa += overheadBreakdown.gasPaisa;
    summary.otherOverheadPaisa += overheadBreakdown.otherPaisa;
    summary.overheadPaisa += overheadPaisa;
    summary.totalCostPaisa += totalCostPaisa;
    summary.sellingPricePaisa = sellingPricePaisa || summary.sellingPricePaisa;
    productSummaries.set(summaryKey, summary);

    return {
      _id: run._id.toString(),
      runDate: run.runDate,
      productId,
      productName,
      sku: product?.sku ?? "",
      plannedOutputQty: Number(run.plannedOutputQty ?? 0),
      actualOutputQty: outputQty,
      yieldVariancePct: Number(run.yieldVariancePct ?? 0),
      rawMaterialCostPaisa,
      packagingCostPaisa,
      labourPaisa: overheadBreakdown.labourPaisa,
      powerPaisa: overheadBreakdown.powerPaisa,
      gasPaisa: overheadBreakdown.gasPaisa,
      otherOverheadPaisa: overheadBreakdown.otherPaisa,
      overheadPaisa,
      totalCostPaisa,
      costPerPacketPaisa,
      sellingPricePaisa,
      marginPaisa,
      marginPct: marginPercent(sellingPricePaisa, marginPaisa),
    };
  });

  const products = Array.from(productSummaries.values())
    .map((summary) => {
      const costPerPacketPaisa = summary.outputQty > 0 ? Math.round(summary.totalCostPaisa / summary.outputQty) : 0;
      const marginPaisa = calculateMarginPaisa(summary.sellingPricePaisa, costPerPacketPaisa);
      return {
        ...summary,
        costPerPacketPaisa,
        marginPaisa,
        marginPct: marginPercent(summary.sellingPricePaisa, marginPaisa),
      };
    })
    .sort((left, right) => left.productName.localeCompare(right.productName));

  const totals = reportRuns.reduce((total, run) => ({
    runCount: total.runCount + 1,
    outputQty: total.outputQty + run.actualOutputQty,
    rawMaterialCostPaisa: total.rawMaterialCostPaisa + run.rawMaterialCostPaisa,
    packagingCostPaisa: total.packagingCostPaisa + run.packagingCostPaisa,
    labourPaisa: total.labourPaisa + run.labourPaisa,
    powerPaisa: total.powerPaisa + run.powerPaisa,
    gasPaisa: total.gasPaisa + run.gasPaisa,
    otherOverheadPaisa: total.otherOverheadPaisa + run.otherOverheadPaisa,
    overheadPaisa: total.overheadPaisa + run.overheadPaisa,
    totalCostPaisa: total.totalCostPaisa + run.totalCostPaisa,
  }), {
    runCount: 0,
    outputQty: 0,
    rawMaterialCostPaisa: 0,
    packagingCostPaisa: 0,
    labourPaisa: 0,
    powerPaisa: 0,
    gasPaisa: 0,
    otherOverheadPaisa: 0,
    overheadPaisa: 0,
    totalCostPaisa: 0,
  });
  const totalCostPerPacketPaisa = totals.outputQty > 0 ? Math.round(totals.totalCostPaisa / totals.outputQty) : 0;
  const weightedSellingPricePaisa = totals.outputQty > 0
    ? Math.round(products.reduce((total, product) => total + product.sellingPricePaisa * product.outputQty, 0) / totals.outputQty)
    : 0;
  const totalMarginPaisa = calculateMarginPaisa(weightedSellingPricePaisa, totalCostPerPacketPaisa);

  return {
    runs: reportRuns,
    products,
    totals: {
      ...totals,
      costPerPacketPaisa: totalCostPerPacketPaisa,
      sellingPricePaisa: weightedSellingPricePaisa,
      marginPaisa: totalMarginPaisa,
      marginPct: marginPercent(weightedSellingPricePaisa, totalMarginPaisa),
    },
    method: {
      valuation: "Raw materials and packaging are valued at weighted-average cost (WAC); WAC is recomputed after each posted purchase.",
      posting: "Each production run snapshots the WAC of every issued component at posting, so historical run costs do not change when later purchase prices move.",
      overheads: "Direct overheads are allocated to a production run as labour, power, gas or other; editing an overhead recalculates that run's overhead total and cost per packet.",
      costFormula: "Cost per packet = (raw material + packaging + direct overheads) ÷ actual good output.",
      marginFormula: "Margin per packet = product selling price − cost per packet. Margin % is margin ÷ selling price.",
    },
  };
}

export async function getCostingReportPayload(input: { from?: Date; to?: Date; productId?: string } = {}): Promise<ReportPayload> {
  const report = await getCostingReport(input);
  const generatedAt = new Date();
  const totals = report.totals;

  const sections: ReportSection[] = [
    {
      key: "costing-products",
      title: "Product cost and margin",
      description: "Product-level aggregation of posted production runs, using stored run costs and current product selling prices.",
      columns: [
        { key: "productName", label: "Product", width: 155 },
        { key: "sku", label: "SKU", width: 70 },
        { key: "sellingPricePaisa", label: "Selling price", format: "money", width: 90 },
        { key: "runCount", label: "Runs", format: "number", width: 55 },
        { key: "outputQty", label: "Output", format: "number", width: 65 },
        { key: "rawMaterialCostPaisa", label: "Raw material", format: "money", width: 90 },
        { key: "packagingCostPaisa", label: "Packaging", format: "money", width: 85 },
        { key: "overheadPaisa", label: "Overheads", format: "money", width: 85 },
        { key: "totalCostPaisa", label: "Total cost", format: "money", width: 90 },
        { key: "costPerPacketPaisa", label: "Cost / packet", format: "money", width: 90 },
        { key: "marginPaisa", label: "Margin / packet", format: "money", width: 90 },
        { key: "marginPct", label: "Margin %", format: "percent", width: 70 },
      ],
      rows: report.products.map((product) => ({
        productName: product.productName,
        sku: product.sku || "—",
        sellingPricePaisa: product.sellingPricePaisa,
        runCount: product.runCount,
        outputQty: product.outputQty,
        rawMaterialCostPaisa: product.rawMaterialCostPaisa,
        packagingCostPaisa: product.packagingCostPaisa,
        overheadPaisa: product.overheadPaisa,
        totalCostPaisa: product.totalCostPaisa,
        costPerPacketPaisa: product.costPerPacketPaisa,
        marginPaisa: product.marginPaisa,
        marginPct: product.marginPct,
      })),
    },
    {
      key: "costing-runs",
      title: "Run cost ledger",
      description: "Cost snapshots captured at production posting, with labour, power, gas and other overheads separated.",
      columns: [
        { key: "runDate", label: "Run date", format: "date", width: 72 },
        { key: "productName", label: "Product", width: 125 },
        { key: "actualOutputQty", label: "Output", format: "number", width: 60 },
        { key: "yieldVariancePct", label: "Yield variance", format: "percent", width: 75 },
        { key: "rawMaterialCostPaisa", label: "Raw material", format: "money", width: 85 },
        { key: "packagingCostPaisa", label: "Packaging", format: "money", width: 80 },
        { key: "labourPaisa", label: "Labour", format: "money", width: 75 },
        { key: "powerPaisa", label: "Power", format: "money", width: 75 },
        { key: "gasPaisa", label: "Gas", format: "money", width: 75 },
        { key: "otherOverheadPaisa", label: "Other", format: "money", width: 75 },
        { key: "totalCostPaisa", label: "Total cost", format: "money", width: 90 },
        { key: "costPerPacketPaisa", label: "Cost / packet", format: "money", width: 90 },
        { key: "marginPaisa", label: "Margin", format: "money", width: 85 },
        { key: "marginPct", label: "Margin %", format: "percent", width: 70 },
      ],
      rows: report.runs.map((run) => ({
        runDate: run.runDate.toISOString(),
        productName: run.productName,
        actualOutputQty: run.actualOutputQty,
        yieldVariancePct: run.yieldVariancePct,
        rawMaterialCostPaisa: run.rawMaterialCostPaisa,
        packagingCostPaisa: run.packagingCostPaisa,
        labourPaisa: run.labourPaisa,
        powerPaisa: run.powerPaisa,
        gasPaisa: run.gasPaisa,
        otherOverheadPaisa: run.otherOverheadPaisa,
        totalCostPaisa: run.totalCostPaisa,
        costPerPacketPaisa: run.costPerPacketPaisa,
        marginPaisa: run.marginPaisa,
        marginPct: run.marginPct,
      })),
      totals: {
        runDate: "Total",
        actualOutputQty: totals.outputQty,
        rawMaterialCostPaisa: totals.rawMaterialCostPaisa,
        packagingCostPaisa: totals.packagingCostPaisa,
        labourPaisa: totals.labourPaisa,
        powerPaisa: totals.powerPaisa,
        gasPaisa: totals.gasPaisa,
        otherOverheadPaisa: totals.otherOverheadPaisa,
        totalCostPaisa: totals.totalCostPaisa,
        costPerPacketPaisa: totals.costPerPacketPaisa,
        marginPaisa: totals.marginPaisa,
        marginPct: totals.marginPct,
      },
    },
  ];

  return {
    key: "costing",
    title: "Cost and margin by run",
    subtitle: "Weighted-average material cost, direct run overheads, cost per packet and margin for posted production.",
    generatedAt: generatedAt.toISOString(),
    rangeLabel: formatRangeLabel({ from: input.from, to: input.to }, generatedAt),
    summary: [
      { label: "Posted output", value: totals.outputQty, format: "number", note: `${totals.runCount} runs in scope` },
      { label: "Total run cost", value: totals.totalCostPaisa, format: "money", note: "Material, packaging and overheads" },
      { label: "Cost / packet", value: totals.costPerPacketPaisa, format: "money", note: "Weighted across posted output" },
      { label: "Weighted selling price", value: totals.sellingPricePaisa, format: "money", note: "Current product master prices" },
      { label: "Margin / packet", value: totals.marginPaisa, format: "money", note: `${totals.marginPct.toFixed(2)}% of selling price` },
    ],
    sections,
    notes: [
      report.method.valuation,
      report.method.posting,
      report.method.overheads,
      report.method.costFormula,
      report.method.marginFormula,
      "Only posted production runs are included. Cancelled runs remain in the audit trail and are excluded from costing totals.",
    ],
  };
}
