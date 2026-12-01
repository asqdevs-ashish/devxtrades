import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PwaManager } from "@/components/PwaManager";
import { Toaster } from "@/components/toast";

export const metadata: Metadata = {
  title: "MarketPulse — Forex, Crypto & Commodities analysis",
  description:
    "TradingView-inspired technical analysis PWA for Forex, Cryptocurrency and Commodities. Live Binance data, EMA-first indicators, drawing tools, alerts, backtesting and paper trading.",
  applicationName: "MarketPulse",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "MarketPulse",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192" }],
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#070b13" },
    { media: "(prefers-color-scheme: light)", color: "#f5f7fb" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

const themeScript = `
(function(){
  try {
    var raw = localStorage.getItem('marketpulse-v1');
    var theme = 'dark';
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.state && parsed.state.settings && parsed.state.settings.theme) {
        theme = parsed.state.settings.theme;
      }
    }
    if (theme === 'light') document.documentElement.classList.add('light');
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh">
        {children}
        <Toaster />
        <PwaManager />
      </body>
    </html>
  );
}