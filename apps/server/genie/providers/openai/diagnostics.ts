import "dotenv/config";
import { db } from "@twiggy/database";
import { settings, usd, offline } from "./config";
import { provider } from "../index";
const c = settings();
const yes = (v: boolean) => (v ? "yes" : "no");
if (process.argv[2] === "doctor") {
  console.log("Offline diagnostics · no provider request");
  console.log(
    "Private configuration file",
    c.file,
    "· key configured",
    yes(c.hasKey),
  );
  console.log("OpenAI enabled", yes(c.enabled), "· configured model", c.model);
  console.log(
    "Pricing",
    c.pricing?.version ?? "unavailable",
    "· limits valid",
    yes(c.valid),
  );
  console.log(
    "Selected Genie engine",
    provider().name,
    "· live testing flag",
    yes(c.live),
  );
  console.log(
    "Live authorization present",
    yes(
      !c.reason &&
        c.live &&
        !offline() &&
        process.env.TWIGGY_AUTHORIZE_PAID === "yes",
    ),
  );
  console.log("Configuration", c.reason ?? "ready for explicitly selected use");
}
try {
  const [all, holds, anomalies] = await db.$transaction(
    [
      db.openAIUsage.aggregate({
        _count: true,
        _sum: {
          chargedNano: true,
          inputNano: true,
          outputNano: true,
          inputTokens: true,
          outputTokens: true,
          cachedTokens: true,
          reasoning: true,
        },
      }),
      db.openAIUsage.findMany({
        where: { state: { in: ["RESERVED", "UNRESOLVED"] } },
        select: { id: true, createdAt: true, state: true, chargedNano: true },
      }),
      db.openAIUsage.count({ where: { state: "ANOMALY" } }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  const a = all._sum,
    spent = a.chargedNano ?? 0n;
  console.log(
    "PostgreSQL ledger ready · requests",
    all._count,
    "· pricing anomalies",
    anomalies,
  );
  console.log(
    "Estimated application usage including holds",
    usd(spent),
    "· allowance",
    c.valid ? usd(c.total) : "invalid",
    "· remaining",
    usd(c.valid && c.total > spent && !anomalies ? c.total - spent : 0n),
  );
  console.log(
    "Reported input",
    a.inputTokens ?? 0,
    "· cached",
    a.cachedTokens ?? 0,
    "· input estimate",
    usd(a.inputNano ?? 0n),
  );
  console.log(
    "Reported output",
    a.outputTokens ?? 0,
    "· reasoning",
    a.reasoning ?? 0,
    "· output estimate",
    usd(a.outputNano ?? 0n),
  );
  console.log(
    "Unresolved or in flight",
    holds.length,
    "· held",
    usd(holds.reduce((s, h) => s + h.chargedNano, 0n)),
  );
  if (process.argv[2] === "usage")
    for (const h of holds)
      console.log(
        h.id.slice(0, 12),
        h.createdAt.toISOString(),
        h.state,
        usd(h.chargedNano),
      );
  console.log(
    "Application estimates only. Account access and balance have not been checked.",
  );
} catch {
  console.error("Ledger unavailable. Paid execution blocked.");
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
