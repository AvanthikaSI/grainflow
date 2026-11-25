import Link from "next/link";
import { ArrowUpRight, Boxes, ClipboardList, PackageCheck, Tag, Users } from "lucide-react";
import { requirePageAccess } from "@/src/lib/auth-guards";

export const dynamic = "force-dynamic";

const masters = [
  { resource: "products", title: "Products", description: "Pack sizes, HSN, GST rate and selling price.", icon: PackageCheck },
  { resource: "customers", title: "Customers", description: "Retailers, distributors, GSTIN and state.", icon: Users },
  { resource: "suppliers", title: "Suppliers", description: "Vendors for raw material and packaging receipts.", icon: Users },
  { resource: "inventory-items", title: "Inventory items", description: "Raw materials, packaging, units and reorder levels.", icon: Boxes },
  { resource: "bom", title: "Bills of materials", description: "Batch recipes with line quantities and versions.", icon: ClipboardList },
  { resource: "price-list", title: "Price lists", description: "Optional customer-specific product prices.", icon: Tag },
];

export default async function MastersPage() {
  await requirePageAccess("/admin/masters");

  return (
    <main className="page-wrap">
      <div className="page-heading">
        <div>
          <p className="eyebrow">MASTER DATA</p>
          <h1>Configure the factory</h1>
          <p className="subtitle">Every downstream order, BOM, invoice and stock movement reads from these records.</p>
        </div>
      </div>

      <section className="card-grid">
        {masters.map((master) => {
          const Icon = master.icon;
          return (
            <Link key={master.resource} href={`/admin/masters/${master.resource}`} className="master-card">
              <span className="card-icon"><Icon size={19} /></span>
              <div><strong>{master.title}</strong><p>{master.description}</p></div>
              <ArrowUpRight size={17} />
            </Link>
          );
        })}
      </section>
    </main>
  );
}
