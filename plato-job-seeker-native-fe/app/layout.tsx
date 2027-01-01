import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { WebVitals } from "@/components/web-vitals";
import { CardFx } from "@/components/card-fx";
import { SITE } from "@/lib/site";

// Font files live in the repo: a build must not depend on what Google Fonts answers that day.
const plusJakartaSans = localFont({
  src: "./fonts/PlusJakartaSans.woff2",
  variable: "--font-plus-jakarta-sans",
  weight: "200 800",
});

const geistMono = localFont({
  src: "./fonts/GeistMono.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: "Plato Job Seeker",
  description: "Plato finds the jobs that match your CV on LinkedIn and employers' career sites, and applies to the ones you choose.",
  icons: { icon: "/favicon.ico", apple: "/logo.png" },
};

// Mobile browser chrome in the logo's cobalt.
export const viewport: Viewport = { themeColor: "#005ba7" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${plusJakartaSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <WebVitals />
        <CardFx />
        {children}
      </body>
    </html>
  );
}
