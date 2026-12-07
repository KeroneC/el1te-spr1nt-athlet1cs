import type { Metadata, Viewport } from "next";
import "./staff-design.css";

export const metadata: Metadata = {
  title: "Admin | El1te Spr1nt Athlet1cs",
  icons: { icon: "/favicon.png", apple: "/brand/el1te-mark-black.png" },
  manifest: "/admin/manifest.webmanifest",
  appleWebApp: { capable: true, title: "El1te Admin" },
  robots: { index: false, follow: false, nocache: true }
};
export const viewport: Viewport = { viewportFit: "cover", themeColor: "#101820" };

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return <div className="el1te-admin-app">{children}</div>;
}
