import type { NextConfig } from "next";

// Cache Components is deliberately OFF: almost every page in this app is per-user,
// RLS-scoped data read at request time. See CLAUDE.md > Conventions.
const nextConfig: NextConfig = {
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
