import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from "react";

import "./globals.css";

import NavBar from "@/components/NavBar";
import MotionPreferences from "@/components/MotionPreferences";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Overlap",
  description: "See what every coding agent on your team is doing.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <MotionPreferences>
          <TooltipProvider delayDuration={200}>
            <Suspense fallback={null}>
              <NavBar />
            </Suspense>
            {children}
            <Toaster theme="light" position="bottom-right" visibleToasts={3} />
          </TooltipProvider>
        </MotionPreferences>
      </body>
    </html>
  );
}
