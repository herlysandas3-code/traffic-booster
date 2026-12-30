import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Traffic Booster",
  description:
    "Dashboard for the Traffic Booster organic growth engine. Phase 2: Blogger, Search Console and Google Analytics 4 integrations.",
  icons: {
    icon: "/logo.svg"
  }
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
