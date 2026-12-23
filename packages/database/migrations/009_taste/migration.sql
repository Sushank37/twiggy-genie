ALTER TABLE "Account"
 ADD COLUMN "rememberTaste" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN "learnFeedback" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN "pauseSuggestions" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN "tasteSince" TIMESTAMP(3),
 ADD COLUMN "tasteRevision" INTEGER NOT NULL DEFAULT 0,
 ADD COLUMN "signals" JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof("signals")='array' AND jsonb_array_length("signals")<=100);
