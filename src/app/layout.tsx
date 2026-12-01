import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { getPublicBranding } from "@/server/settings";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export async function generateMetadata(): Promise<Metadata> {
  const { companyName, logoUrl } = await getPublicBranding();
  return {
    title: { default: `Shipment Tracking · ${companyName}`, template: `%s · ${companyName}` },
    description: "Delivery tracking and shipment management across all couriers.",
    icons: logoUrl ? { icon: logoUrl } : undefined,
  };
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
