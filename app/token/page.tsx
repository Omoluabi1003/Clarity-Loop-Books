import type { Metadata } from "next";
import { TokenApp } from "@/components/TokenApp";

// The token app lives at /token inside the studio app but installs as
// its own home-screen app: its own manifest (start_url /token), its
// own name ("CL Token"), its own gold-key icon (the segment icon files
// app/token/icon.tsx and app/token/apple-icon.tsx, which the manifest
// also points at), and no search indexing. iOS does not install from
// the manifest the way Android does — it reads this page's own head
// tags — so the apple web-app title is set here, and the legacy
// apple-mobile-web-app-capable tag is emitted through `other` because
// Next's appleWebApp.capable only emits the standard
// mobile-web-app-capable name, which iOS does not act on. The main
// app's PWA setup and icons are untouched. The service worker is
// network-first for page loads and caches this page after the first
// online visit, which is what lets the installed token open offline
// afterwards.
export const metadata: Metadata = {
  title: "Clarity Loop Token",
  description: "The Clarity Loop token. Private: codes for two people only.",
  applicationName: "CL Token",
  manifest: "/token.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "CL Token",
  },
  icons: {
    apple: [{ url: "/token/apple-icon", sizes: "180x180", type: "image/png" }],
  },
  robots: { index: false, follow: false },
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
};

export default function TokenPage() {
  return <TokenApp />;
}
