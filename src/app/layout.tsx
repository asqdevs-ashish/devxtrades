import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PwaManager } from "@/components/PwaManager";
import { Toaster } from "@/components/toast";

export const metadata: Metadata = {
  title: { default: "DEVXTRADES", template: "%s · DEVXTRADES" },
  description:
    "DEVXTRADES: personal trading-analysis terminal for Forex, Crypto and Commodities. Free data sources, EMA-first indicators, drawing tools, server-side alerts, backtesting and paper trading.",
  applicationName: "DEVXTRADES",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "DEVXTRADES",
    statusBarStyle: "black-translucent",
  },
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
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

// First paint: apply the cached colour theme (devxtrades-theme, written by ThemeManager — preset + mode + CSS
// variables, nothing private) before React hydrates, so neither the app nor the sign-in page flashes the default.
// Older installs only have the Dark/Light choice inside the workspace copy: honour that.
const themeScript = `
(function(){
  try {
    var root = document.documentElement;
    var cached = JSON.parse(localStorage.getItem('devxtrades-theme') || 'null');
    if (cached && cached.vars) {
      for (var k in cached.vars) if (k.indexOf('--') === 0) root.style.setProperty(k, cached.vars[k]);
      if (cached.mode === 'light') root.classList.add('light');
      root.dataset.theme = cached.preset || 'midnight';
      root.dataset.mode = cached.mode === 'light' ? 'light' : 'dark';
      root.style.colorScheme = cached.mode === 'light' ? 'light' : 'dark';
      return;
    }
    var raw = localStorage.getItem('devxtrades-v1') || localStorage.getItem('marketpulse-v1');
    var theme = 'dark';
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.state && parsed.state.settings && parsed.state.settings.theme) theme = parsed.state.settings.theme;
    }
    if (theme === 'system') theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    if (theme === 'light') root.classList.add('light');
    root.style.colorScheme = theme === 'light' ? 'light' : 'dark';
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