import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Traffic Booster",
  description:
    "Dashboard for the Traffic Booster organic growth engine. Phase 1: foundation and Blogger connection.",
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
