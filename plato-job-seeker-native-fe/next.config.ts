import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone", // the Docker image runs .next/standalone/server.js
  // The email sign-in comes back here with a single-use code in the address: never pass it on as a Referer.
  async headers() {
    return [{ source: "/integrations/email/callback", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] }];
  },
  // The legal pages moved to the landing site; old links (the Chrome Web Store listing, emails) still work.
  async redirects() {
    return [
      { source: "/privacy", destination: "https://platohiring.com/privacy/", permanent: true },
      { source: "/terms", destination: "https://platohiring.com/terms/", permanent: true },
      // Plans and tokens moved from /tokens to /plans (board 4d); old links and bookmarks still land.
      { source: "/tokens", destination: "/plans", permanent: false },
      // Career is closed (owner, 1 Jan 2027). Its pages stay in the code; the API answers 410 (career-closed.guard.ts).
      { source: "/career/:path*", destination: "/", permanent: false },
      // The Extension page is gone: Connect Chrome is a modal. Old links and the extension's "Get my code" land on it.
      { source: "/extension", destination: "/profile/settings?connect=chrome", permanent: false },
    ];
  },
};

export default nextConfig;
