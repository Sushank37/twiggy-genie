import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { runtimeDatabase } from "./runtime";
export const db = new PrismaClient(
  process.env.NODE_ENV === "production"
    ? {
        datasourceUrl: runtimeDatabase(
          process.env.DATABASE_URL ?? "",
          !!(process.env.RENDER || process.env.RENDER_EXTERNAL_URL),
        ),
      }
    : undefined,
);
