-- CreateTable
CREATE TABLE "DiningGroup" (
    "id" UUID NOT NULL,
    "hostId" UUID NOT NULL,
    "config" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "invite" TEXT,
    "inviteUntil" TIMESTAMP(3),
    "expires" TIMESTAMP(3) NOT NULL,
    "created" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "plans" JSONB NOT NULL DEFAULT '[]',
    "pollClosed" BOOLEAN NOT NULL DEFAULT false,
    "proof" TEXT,
    "ack" TEXT,
    "binding" TEXT,
    "until" TIMESTAMP(3),
    "orderId" UUID,
    "receipt" JSONB,

    CONSTRAINT "DiningGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupSeat" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "preferences" JSONB,
    "ready" TEXT,
    "vote" TEXT,
    "joined" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "departed" TIMESTAMP(3),
    "seen" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GroupSeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GroupEvent" (
    "groupId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "operation" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "created" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GroupEvent_pkey" PRIMARY KEY ("groupId","version")
);

-- CreateIndex
CREATE UNIQUE INDEX "DiningGroup_invite_key" ON "DiningGroup"("invite");

-- CreateIndex
CREATE UNIQUE INDEX "DiningGroup_orderId_key" ON "DiningGroup"("orderId");

-- CreateIndex
CREATE INDEX "DiningGroup_hostId_created_idx" ON "DiningGroup"("hostId", "created");

-- CreateIndex
CREATE INDEX "DiningGroup_expires_idx" ON "DiningGroup"("expires");

-- CreateIndex
CREATE INDEX "GroupSeat_ownerId_departed_idx" ON "GroupSeat"("ownerId", "departed");

-- CreateIndex
CREATE UNIQUE INDEX "GroupSeat_groupId_ownerId_key" ON "GroupSeat"("groupId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "GroupEvent_groupId_operation_key" ON "GroupEvent"("groupId", "operation");

-- AddForeignKey
ALTER TABLE "DiningGroup" ADD CONSTRAINT "DiningGroup_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "EvalUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiningGroup" ADD CONSTRAINT "DiningGroup_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupSeat" ADD CONSTRAINT "GroupSeat_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "DiningGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupSeat" ADD CONSTRAINT "GroupSeat_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "EvalUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GroupEvent" ADD CONSTRAINT "GroupEvent_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "DiningGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DiningGroup" ADD CHECK ("version">0 AND "state" IN ('OPEN','LOCKED','REVIEW','SECOND','ORDERED','ENDED') AND jsonb_typeof("lines")='array' AND jsonb_array_length("lines")<=60);
ALTER TABLE "GroupSeat" ADD CHECK (char_length(name) BETWEEN 1 AND 40);

