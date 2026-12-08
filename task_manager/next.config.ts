// next.config.ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Исключаем Prisma и pg из компиляции Turbopack
  serverExternalPackages: ["@prisma/client", "pg"],
  // Не сообщаем версию фреймворка в заголовке X-Powered-By
  poweredByHeader: false,
  // Лимит тела Server Actions под импорт крупных годовых снимков (в Nginx стоит 10m)
  experimental: {
    serverActions: {
      bodySizeLimit: "8mb",
    },
  },
};

export default nextConfig;