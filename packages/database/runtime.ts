export function runtimeDatabase(raw: string, hosted: boolean) {
  try {
    const u = new URL(raw);
    const local =
      !hosted &&
      ["127.0.0.1", "localhost", "postgres82"].includes(u.hostname) &&
      u.pathname === "/twiggy_demo_local";
    if (
      u.protocol !== "postgresql:" ||
      !u.password ||
      u.username !== "twiggy_runtime" ||
      u.hash ||
      (!local &&
        (!/^ep-[a-z0-9-]+-pooler(?:\.c-\d+)?\.ap-southeast-1\.aws\.neon\.tech$/.test(
          u.hostname,
        ) ||
          u.pathname !== "/twiggy_demo" ||
          (u.port && u.port !== "5432") ||
          u.searchParams.get("sslmode") !== "require" ||
          u.searchParams.get("sslaccept") !== "strict"))
    )
      throw Error();
    // Use a new allowlisted query. No arbitrary Prisma session options.
    u.search =
      "connection_limit=4&pool_timeout=5&connect_timeout=8&socket_timeout=15";
    if (!local) u.search += "&sslmode=require&sslaccept=strict&pgbouncer=true";
    return u.href;
  } catch {
    throw Error("Invalid runtime database");
  }
}
