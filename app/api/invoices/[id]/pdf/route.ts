import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/src/lib/api";
import { connectDB } from "@/src/lib/db";
import { requireApiAccess } from "@/src/lib/auth-guards";
import { createInvoicePdf } from "@/src/lib/invoice-pdf";
import { getSettings } from "@/src/lib/settings";
import { getInvoiceDetail } from "@/src/services/sales.service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_: NextRequest, { params }: { params: { id: string } }) {
  return withErrorHandling(async () => {
    await connectDB();
    const actor = await requireApiAccess("invoices.read");
    const [detail, settings] = await Promise.all([
      getInvoiceDetail(params.id, actor),
      getSettings(),
    ]);
    const bytes = await createInvoicePdf({ invoice: detail.invoice as never, settings });
    const filename = detail.invoice.invoiceNumber.replace(/[^a-z0-9-]+/gi, "-");
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  });
}
