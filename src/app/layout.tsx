import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans, Space_Grotesk } from "next/font/google";
import Header from "@/components/Header";
import { THEME_SCRIPT } from "@/lib/themeScript";
import "./globals.css";

const display = Space_Grotesk({ variable: "--font-display", subsets: ["latin"], weight: ["500", "700"] });
const bodyFont = IBM_Plex_Sans({ variable: "--font-body", subsets: ["latin"], weight: ["400", "500", "600"] });
const mono = IBM_Plex_Mono({ variable: "--font-mono", subsets: ["latin"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Paper Desk",
  description: "Paper trading desk for the Indian stock market: Sunday prep, daily analysis, Saturday review.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The script below may change data-theme before React hydrates, so the mismatch on <html> is expected.
    <html lang="en" data-theme="light" suppressHydrationWarning className={`${display.variable} ${bodyFont.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Header />
        <div className="wrap">
          <main>{children}</main>
          <p className="foot">
            Educational paper-trading tool for the Indian market, not investment advice. Prices and indicators come from Yahoo Finance daily data;
            fundamentals, money flow and news come from Claude&apos;s web search and can be stale or wrong. Verify on NSE/BSE or your broker. NSE holidays aren&apos;t tracked.
          </p>
        </div>
      </body>
    </html>
  );
}
