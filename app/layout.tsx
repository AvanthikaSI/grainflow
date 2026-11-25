import type { Metadata } from "next";
import { OfflineSync } from "@/src/components/offline-sync";
import "./globals.css";

export const metadata: Metadata = {
  title: "Grainflow | Order to Audit",
  description: "Operational control for modern food manufacturing.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><OfflineSync />{children}</body></html>;
}
