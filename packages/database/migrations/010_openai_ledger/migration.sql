CREATE TABLE "OpenAIUsage" (
  id TEXT PRIMARY KEY,
  session TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'openai',
  model TEXT NOT NULL,
  pricing TEXT NOT NULL,
  category TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "inputBound" INTEGER NOT NULL CHECK ("inputBound" > 0),
  "outputBound" INTEGER NOT NULL CHECK ("outputBound" > 0),
  "reservedNano" BIGINT NOT NULL CHECK ("reservedNano" > 0),
  "chargedNano" BIGINT NOT NULL CHECK ("chargedNano" >= 0),
  state TEXT NOT NULL DEFAULT 'RESERVED' CHECK (state IN ('RESERVED','UNRESOLVED','SETTLED','ANOMALY')),
  error TEXT, "providerId" TEXT,
  "inputTokens" INTEGER, "outputTokens" INTEGER, "cachedTokens" INTEGER,
  "writeTokens" INTEGER, "shortWrites" INTEGER, reasoning INTEGER,
  "inputNano" BIGINT, "outputNano" BIGINT, "durationMs" INTEGER,
  CHECK ((state IN ('RESERVED','UNRESOLVED') AND "chargedNano" = "reservedNano" AND "resolvedAt" IS NULL)
    OR (state IN ('SETTLED','ANOMALY') AND "resolvedAt" IS NOT NULL AND
        "inputNano" IS NOT NULL AND "outputNano" IS NOT NULL AND "chargedNano" = "inputNano" + "outputNano"))
);
CREATE INDEX "OpenAIUsage_session_idx" ON "OpenAIUsage"(session);
CREATE INDEX "OpenAIUsage_state_idx" ON "OpenAIUsage"(state);
