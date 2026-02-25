import type { Metadata } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import { Toaster } from "react-hot-toast";
import { WalletProvider } from "@/components/providers/WalletProvider";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Lock Games — Stake Your Conviction",
  description:
    "Conviction-locked on-chain games on Solana. Stake $LOCK, prove your diamond hands, and play In-Between, Lottery, and Baccarat — powered by MagicBlock.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning style={{ colorScheme: "dark" }}>
      <head>
        <meta name="theme-color" content="#0D0D0D" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body
        className={`${inter.variable} ${spaceGrotesk.variable} antialiased`}
        suppressHydrationWarning
      >
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-gold-primary focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-bg-dark"
        >
          Skip to content
        </a>
        <WalletProvider>
          {children}
          <Toaster
            position="bottom-center"
            toastOptions={{
              style: {
                background: "#1A1A1A",
                color: "#F5F5F5",
                border: "1px solid #2E2E2E",
              },
              success: {
                iconTheme: {
                  primary: "#CFB53B",
                  secondary: "#1A1A1A",
                },
              },
              error: {
                iconTheme: {
                  primary: "#E63950",
                  secondary: "#1A1A1A",
                },
              },
            }}
          />
        </WalletProvider>
      </body>
    </html>
  );
}
