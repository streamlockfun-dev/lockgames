import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  turbopack: {
    // Use web directory as root so resolution and lockfile detection don’t use repo root
    root: path.resolve(process.cwd()),
  },
};

export default nextConfig;
