import { Types } from "mongoose";
import { AppError } from "@/src/lib/apiError";
import { connectDB } from "@/src/lib/db";
import type { Role } from "@/src/lib/rbac";
import { Customer, User, Visit } from "@/src/models";

function objectId(value: string) {
  if (!Types.ObjectId.isValid(value)) throw new AppError(400, `Invalid identifier: ${value}`);
  return new Types.ObjectId(value);
}

export async function createVisit(input: {
  customerId: string;
  salesmanId: string;
  lat: number;
  lng: number;
  accuracyMeters?: number;
  capturedAt?: Date;
  source?: "gps" | "manual";
  notes?: string;
}, actorId?: string, actorRole?: Role) {
  await connectDB();

  const [customer, salesman] = await Promise.all([
    Customer.findById(objectId(input.customerId)).lean(),
    User.findById(objectId(input.salesmanId)).lean(),
  ]);
  if (!customer || customer.isActive === false) throw new AppError(404, "Active customer not found");
  if (!salesman || salesman.isActive === false) throw new AppError(404, "Active salesman not found");

  if (actorRole === "salesman") {
    if (!actorId || salesman._id.toString() !== actorId) {
      throw new AppError(403, "Salesmen can only log their own visits");
    }
    const assigned = (salesman.assignedCustomers ?? []).map((id: unknown) => String(id));
    if (assigned.length && !assigned.includes(customer._id.toString())) {
      throw new AppError(403, "This customer is not assigned to you");
    }
  }

  return Visit.create({
    customerId: customer._id,
    salesmanId: salesman._id,
    lat: input.lat,
    lng: input.lng,
    accuracyMeters: input.accuracyMeters,
    capturedAt: input.capturedAt ?? new Date(),
    source: input.source ?? "gps",
    notes: input.notes,
  });
}

export async function listVisitsForSalesman(salesmanId: string, limit = 20) {
  await connectDB();
  return Visit.find({ salesmanId: objectId(salesmanId) })
    .sort({ capturedAt: -1 })
    .limit(Math.min(Math.max(limit, 1), 100))
    .populate("customerId", "name state phone")
    .lean();
}
