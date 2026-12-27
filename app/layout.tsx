import type { Metadata, Viewport } from "next";
import { Inter, Noto_Sans_Devanagari, Noto_Sans_Tamil } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
// Loaded only when a message uses the script.
const devanagari = Noto_Sans_Devanagari({ variable: "--font-devanagari", subsets: ["devanagari"], preload: false });
const tamil = Noto_Sans_Tamil({ variable: "--font-tamil", subsets: ["tamil"], preload: false });

export const metadata: Metadata = {
  title: { default: "Dellivery NDR Rescue", template: "%s | Dellivery NDR Rescue" },
  description: "Resolves failed deliveries by chat and writes the outcome to the TMS.",
};
export const viewport: Viewport = { themeColor: "#ffffff" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${devanagari.variable} ${tamil.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
