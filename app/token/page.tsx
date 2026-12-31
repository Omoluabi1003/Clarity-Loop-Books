import type { Metadata } from "next";
import { TokenApp } from "@/components/TokenApp";

// The token app lives at /token inside the studio app but installs as
// its own home-screen app: its own manifest (start_url /token), its
// own name, and no search indexing. It reuses the studio's icon files
// and the root layout's apple web-app settings, so the main app's PWA
// setup is untouched. The service worker is network-first for page
// loads and caches this page after the first online visit, which is
// what lets the installed token open offline afterwards.
export const metadata: Metadata = {
  title: "Clarity Loop Token",
  description: "The Clarity Loop token. Private: codes for two people only.",
  manifest: "/token.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "CL Token",
  },
  icons: {
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  robots: { index: false, follow: false },
};

export default function TokenPage() {
  return <TokenApp />;
}
