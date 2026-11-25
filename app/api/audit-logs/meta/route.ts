import { Types } from "mongoose";
import { ok, withErrorHandling } from "@/src/lib/api";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { connectDB } from "@/src/lib/db";
import { AuditLog, User } from "@/src/models";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return withErrorHandling(async () => {
    await connectDB();
    await requireApiAccess("audit-logs.read");

    const [collectionNames, userIds] = await Promise.all([
      AuditLog.distinct("collectionName"),
      AuditLog.distinct("userId"),
    ]);
    const validUserIds = userIds
      .map((id) => String(id))
      .filter((id) => Types.ObjectId.isValid(id));
    const users = await User.find({ _id: { $in: validUserIds } })
      .select("name email role")
      .sort({ name: 1 })
      .lean();

    return ok({
      collections: collectionNames.filter(Boolean).sort(),
      users: users.map((user) => ({
        _id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
      })),
    });
  });
}
