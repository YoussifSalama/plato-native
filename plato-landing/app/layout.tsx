import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { Nav } from "@/components/nav";
import { Footer } from "@/components/footer";
import { Motion } from "@/components/motion";

// Same faces as the web app (plato-job-seeker-native-fe/app/layout.tsx), from the repo so a build needs no Google Fonts.
const sans = localFont({ src: "./fonts/PlusJakartaSans.woff2", variable: "--font-sans", weight: "200 800" });
const mono = localFont({ src: "./fonts/GeistMono.woff2", variable: "--font-mono", weight: "100 900" });

export const metadata: Metadata = {
  metadataBase: new URL("https://platohiring.com"),
  title: { default: "Plato", template: "%s · Plato" },
  description: "Plato for employers is coming. Job seekers: Plato searches, ranks and applies for you at jobs.platohiring.com.",
  icons: { icon: "/logo.png", apple: "/logo.png" },
  openGraph: { title: "Plato", description: "Plato for employers is coming. Job seekers: jobs.platohiring.com.", url: "https://platohiring.com", siteName: "Plato", type: "website" },
};

// Browser chrome matches the night surfaces the page opens on.
export const viewport: Viewport = { themeColor: "#050b16" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Motion />
        <Nav />
        {children}
        <Footer />
      </body>
    </html>
  );
}
