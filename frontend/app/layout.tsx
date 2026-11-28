import type { Metadata, Viewport } from "next";
import "@fontsource-variable/mona-sans/wdth.css";
import "@fontsource-variable/noto-sans-sc";
import "./globals.css";

export const metadata: Metadata = {
  title: "Antares Trading Desk",
  description: "大火 · 交易台：个人 A 股与两融看板、提醒和复盘", // i18n-ignore: server-rendered metadata
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Antares", statusBarStyle: "black-translucent" },
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
};

export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        {/* Paint the saved gain/loss colours before first render, so numbers don't flash the wrong colour. */}
        <script dangerouslySetInnerHTML={{ __html: `try{if(localStorage.getItem("antares.colors")==="intl")document.documentElement.dataset.colors="intl"}catch(e){}` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
