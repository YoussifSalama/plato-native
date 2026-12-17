import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone", // the Docker image runs .next/standalone/server.js
  // The legal pages moved to the landing site; old links (the Chrome Web Store listing, emails) still work.
  async redirects() {
    return [
      { source: "/privacy", destination: "https://platohiring.com/privacy/", permanent: true },
      { source: "/terms", destination: "https://platohiring.com/terms/", permanent: true },
      // Plans and tokens moved from /tokens to /plans (board 4d); old links and bookmarks still land.
      { source: "/tokens", destination: "/plans", permanent: false },
      // The Extension page is gone: Connect Chrome is a modal. Old links and the extension's "Get my code" land on it.
      { source: "/extension", destination: "/profile/settings?connect=chrome", permanent: false },
    ];
  },
};

export default nextConfig;
