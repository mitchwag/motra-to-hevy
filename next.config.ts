import type { NextConfig } from "next";

// Pure static export: everything runs in the browser, the key never touches a server.
// BASE_PATH is set by the Pages workflow (e.g. /motra-to-hevy).
const nextConfig: NextConfig = {
  output: "export",
  basePath: process.env.BASE_PATH || "",
  images: { unoptimized: true },
  trailingSlash: true,
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
};

export default nextConfig;
