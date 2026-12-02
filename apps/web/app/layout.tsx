import type { Metadata } from "next";
import { Inter, Oswald } from "next/font/google";
import { robotsForEnvironment } from "@/lib/public/deployment";
import { LOCAL_CLUB_DESCRIPTION } from "@/lib/public/local-search";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  display: "optional",
  variable: "--font-inter"
});

const oswald = Oswald({
  subsets: ["latin"],
  display: "optional",
  variable: "--font-oswald"
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL ?? "http://localhost:3000"),
  title: {
    default: "El1te Spr1nt Athlet1cs",
    template: "%s | El1te Spr1nt Athlet1cs"
  },
  description: LOCAL_CLUB_DESCRIPTION,
  verification: { google: "8gx5AH6taOHLNNHK0RxBL8JRAxsHXG09MSGnNU2OT7g" },
  robots: robotsForEnvironment(process.env.DEPLOYMENT_ENVIRONMENT, process.env.PUBLIC_INDEXING_ENABLED),
  // Next resolves ./ against the active route, so every page receives its own
  // canonical URL instead of inheriting the homepage URL.
  alternates: { canonical: "./" },
  icons: {
    icon: "/favicon.png",
    apple: "/favicon.png"
  },
  openGraph: {
    title: "El1te Spr1nt Athlet1cs",
    description: "Greatness begins here; hang on for the ride!",
    siteName: "El1te Spr1nt Athlet1cs",
    images: [{ url: "/brand/el1te-logo-white.png", width: 1024, height: 1024 }]
  }
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${inter.variable} ${oswald.variable} antialiased`}>{children}</body>
    </html>
  );
}
