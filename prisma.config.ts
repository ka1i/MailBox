import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";
import { resolveDatabaseUrl } from "./src/lib/config";

loadEnvConfig(process.cwd(), process.env.NODE_ENV === "development");

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: resolveDatabaseUrl(process.env.DATABASE_URL) },
});
