import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, Geist_Mono } from "next/font/google";
import "./globals.css";
import { WebVitals } from "@/components/web-vitals";
import { CardFx } from "@/components/card-fx";

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Plato Job Seeker",
  description: "Plato searches company career sites and LinkedIn, ranks every posting against your profile and applies to the ones you choose.",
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
