// Operator only. Never import the app or read project .env before target checks.
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  lstatSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parse } from "dotenv";
import { PrismaClient } from "@prisma/client";
import { catalogue } from "../packages/database/archive.ts";
import { runtimeDatabase } from "../packages/database/runtime.ts";
import process from "node:process";
import console from "node:console";
import { URL } from "node:url";

const [mode, project, branch, endpoint] = process.argv.slice(2);
const local = mode === "local";
const dir = local
  ? process.env.REHEARSAL_DIR
  : resolve(homedir(), ".config/twiggy-genie/phase82");
function check(path, file = true) {
  const s = lstatSync(path);
  if (
    !(file ? s.isFile() : s.isDirectory()) ||
    s.mode & 0o077 ||
    s.uid !== process.getuid()
  )
    throw Error();
}
function read(name) {
  const path = resolve(dir, name);
  check(path);
  return parse(readFileSync(path));
}
function write(name, body) {
  writeFileSync(resolve(dir, name), body, { mode: 0o600, flag: "wx" });
}
const key = () => randomBytes(32).toString("hex");
let stage = "operator preflight";
async function run() {
  if (
    process.env.CI ||
    process.env.RENDER ||
    process.env.NODE_ENV === "production"
  )
    throw Error();
  if (local && !/^\/private\/tmp\/twig82[a-z0-9-]*\/db$/.test(dir))
    throw Error();
  if (mode === "keys" || local) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    check(dir, false);
    if (!existsSync(resolve(dir, "keys.env")))
      write(
        "keys.env",
        "GENIE_APPROVAL_KEY=" + key() + "\nRUNTIME_PASSWORD=" + key() + "\n",
      );
    if (!local) {
      console.log("Private deployment keys ready");
      return;
    }
  }
  check(dir, false);
  const keys = read("keys.env");
  if (
    ![keys.GENIE_APPROVAL_KEY, keys.RUNTIME_PASSWORD].every((v) =>
      /^[0-9a-f]{64}$/.test(v),
    )
  )
    throw Error();
  const target = read("target.env");
  const url = new URL(target.DIRECT_URL);
  const dbName = local ? "twiggy_demo_local" : "twiggy_demo";
  if (
    url.protocol !== "postgresql:" ||
    url.pathname !== "/" + dbName ||
    !url.password ||
    !url.username ||
    url.hash
  )
    throw Error();
  if (local) {
    if (
      url.hostname !== "127.0.0.1" ||
      url.port !== "55482" ||
      url.username !== "postgres"
    )
      throw Error();
  } else {
    if (
      process.argv.length !== 6 ||
      !["init", "upgrade"].includes(mode) ||
      process.env.TWIGGY_CONFIRM_RELEASE !==
        [project, branch, endpoint].join("/") ||
      target.PROJECT_ID !== project ||
      target.BRANCH_ID !== branch ||
      target.ENDPOINT !== endpoint ||
      !/^[a-z0-9-]{5,80}$/.test(project) ||
      !/^br-[a-z0-9-]+$/.test(branch) ||
      !/^ep-[a-z0-9-]+$/.test(endpoint) ||
      endpoint.endsWith("-pooler") ||
      url.hostname.split(".")[0] !== endpoint ||
      !/^ep-[a-z0-9-]+(?:\.c-\d+)?\.ap-southeast-1\.aws\.neon\.tech$/.test(
        url.hostname,
      ) ||
      (url.port && url.port !== "5432") ||
      url.searchParams.get("sslmode") !== "require"
    )
      throw Error();
  }
  url.search = local
    ? "connection_limit=2"
    : "sslmode=require&sslaccept=strict&connect_timeout=12&connection_limit=2";
  const db = new PrismaClient({ datasourceUrl: url.href });
  try {
    stage = "target identity";
    const [id] =
      await db.$queryRaw`SELECT current_database() AS name, current_setting('server_version_num')::int AS version, current_setting('neon.branch_id',true) AS branch, current_setting('neon.project_id',true) AS project, (SELECT count(*)::int FROM pg_tables WHERE schemaname='public') AS tables, EXISTS (SELECT 1 FROM pg_roles WHERE rolname='twiggy_runtime') AS role`;
    if (
      id.name !== dbName ||
      id.version < 170000 ||
      id.version >= 180000 ||
      (!local &&
        ((id.branch && id.branch !== branch) ||
          (id.project && id.project !== project)))
    )
      throw Error();
    if (
      mode === "upgrade"
        ? !id.role || !id.tables
        : id.tables || id.role || existsSync(resolve(dir, "render.env"))
    )
      throw Error();
    stage = "archive validation";
    const data = catalogue();
    stage = "migration";
    const env = {
      PATH: process.env.PATH,
      HOME: homedir(),
      DATABASE_URL: url.href,
      PRISMA_HIDE_UPDATE_MESSAGE: "1",
      CHECKPOINT_DISABLE: "1",
    };
    const command = spawnSync("corepack", ["pnpm", "db:migrate"], {
      env,
      stdio: "ignore",
      timeout: 120000,
    });
    if (command.status !== 0) throw Error();
    if (mode !== "upgrade") {
      stage = "catalogue transaction";
      process.env.DATABASE_URL = url.href;
      const { seed } = await import("../packages/database/import.ts");
      const { db: writer } = await import("../packages/database/index.ts");
      try {
        await seed();
        if (local) await seed();
      } finally {
        await writer.$disconnect();
      }
    }
    stage = "catalogue verification";
    const venues = await db.restaurant.findMany(),
      dishes = await db.dish.findMany();
    for (const [records, source] of [
      [venues, data.restaurants],
      [dishes, data.dishes],
    ]) {
      if (records.length !== source.length) throw Error();
      const index = new Map(records.map((r) => [r.id, r]));
      for (const r of source) {
        const row = index.get(r.id);
        if (
          !row ||
          Object.entries(r).some(
            ([k, v]) => JSON.stringify(row[k]) !== JSON.stringify(v),
          )
        )
          throw Error();
      }
    }
    if (mode !== "upgrade") {
      stage = "runtime privileges";
      await db.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(
            "CREATE ROLE twiggy_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT",
          );
          await tx.$queryRaw`SELECT set_config('twiggy.runtime_key',${keys.RUNTIME_PASSWORD},true) IS NOT NULL AS ok`;
          await tx.$executeRawUnsafe(
            "DO $$ BEGIN EXECUTE format('ALTER ROLE twiggy_runtime PASSWORD %L',current_setting('twiggy.runtime_key')); END $$",
          );
          await tx.$executeRawUnsafe(
            "GRANT USAGE ON SCHEMA public TO twiggy_runtime",
          );
          await tx.$executeRawUnsafe(
            'GRANT SELECT ON "_prisma_migrations","Restaurant","Dish" TO twiggy_runtime',
          );
          // FOR SHARE requires one UPDATE privilege. Block actual writes.
          await tx.$executeRawUnsafe(
            'GRANT UPDATE(id) ON "Restaurant","Dish" TO twiggy_runtime',
          );
          await tx.$executeRawUnsafe(
            "CREATE FUNCTION block_runtime_catalogue() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Read only catalogue'; END $$",
          );
          for (const name of ["Restaurant", "Dish"])
            await tx.$executeRawUnsafe(
              'CREATE TRIGGER catalogue_read_only BEFORE UPDATE ON "' +
                name +
                "\" FOR EACH STATEMENT WHEN (current_user = 'twiggy_runtime') EXECUTE FUNCTION block_runtime_catalogue()",
            );
          await tx.$executeRawUnsafe(
            'GRANT SELECT,INSERT,UPDATE,DELETE ON "EvalUser","Account","Address","AccessToken","Session","Cart","CartItem","IdempotencyRecord","OrderConfirmation","Conversation","GenieMessage","DiningGroup","GroupSeat","GroupEvent" TO twiggy_runtime',
          );
          await tx.$executeRawUnsafe(
            'GRANT SELECT,INSERT ON "Order","OrderItem","OrderStatusEvent" TO twiggy_runtime',
          );
          await tx.$executeRawUnsafe(
            'GRANT UPDATE(status,"dueAt") ON "Order" TO twiggy_runtime',
          );
          await tx.$executeRawUnsafe(
            "GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO twiggy_runtime",
          );
        },
        { timeout: 30000 },
      );
    }
    stage = "runtime connection";
    const pooled = new URL(url);
    pooled.username = "twiggy_runtime";
    pooled.password = keys.RUNTIME_PASSWORD;
    if (!local) pooled.hostname = pooled.hostname.replace(".", "-pooler.");
    const runtime = runtimeDatabase(pooled.href, !local);
    const app = new PrismaClient({ datasourceUrl: runtime });
    try {
      if ((await app.dish.count()) !== 3000) throw Error();
    } finally {
      await app.$disconnect();
    }
    if (mode !== "upgrade") {
      if (local) {
        pooled.hostname = "postgres82";
        pooled.port = "5432";
      }
      write(
        "render.env",
        "DATABASE_URL=" +
          (local ? runtimeDatabase(pooled.href, false) : runtime) +
          "\nGENIE_APPROVAL_KEY=" +
          keys.GENIE_APPROVAL_KEY +
          "\n",
      );
    }
    console.log(
      JSON.stringify({
        mode,
        local,
        restaurants: venues.length,
        dishes: dishes.length,
        cities: new Set(venues.map((v) => v.city)).size,
        allFields: true,
        seeds: mode === "upgrade" ? 0 : local ? 2 : 1,
      }),
    );
  } finally {
    await db.$disconnect();
  }
}
run().catch(() => {
  console.error(
    "Stopped during " +
      stage +
      ". Inspect target privately before further action.",
  );
  process.exitCode = 1;
});
