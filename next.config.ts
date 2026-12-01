import type { NextConfig } from "next";

// Cache Components is deliberately OFF: almost every page in this app is per-user,
// RLS-scoped data read at request time. See CLAUDE.md > Conventions.
const nextConfig: NextConfig = {
  experimental: {
    // Spreadsheet imports and logo uploads go through server actions. Vercel caps request
    // bodies at 4.5 MB, so files are limited to 4 MB in the app.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
