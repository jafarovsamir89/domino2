-- Restore additive social schema drift on both fresh and previously provisioned databases.

BEGIN;

ALTER TABLE "DirectMessage" ADD COLUMN IF NOT EXISTS "clientMessageId" TEXT;

CREATE TABLE IF NOT EXISTS "direct_message_thread" (
    "playerAId" TEXT NOT NULL,
    "playerBId" TEXT NOT NULL,
    "lastMessageId" TEXT,
    "lastMessageAt" TIMESTAMP(3),
    "unreadCountA" INTEGER NOT NULL DEFAULT 0,
    "unreadCountB" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "fcm_token" (
    "id" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fcm_token_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "direct_message_thread_playerAId_lastMessageAt_idx" ON "direct_message_thread"("playerAId", "lastMessageAt");

CREATE INDEX IF NOT EXISTS "direct_message_thread_playerBId_lastMessageAt_idx" ON "direct_message_thread"("playerBId", "lastMessageAt");

CREATE UNIQUE INDEX IF NOT EXISTS "direct_message_thread_playerAId_playerBId_key" ON "direct_message_thread"("playerAId", "playerBId");

CREATE UNIQUE INDEX IF NOT EXISTS "fcm_token_token_key" ON "fcm_token"("token");

CREATE INDEX IF NOT EXISTS "fcm_token_playerId_idx" ON "fcm_token"("playerId");

CREATE INDEX IF NOT EXISTS "DirectMessage_receiverPlayerId_readAt_idx" ON "DirectMessage"("receiverPlayerId", "readAt");

CREATE INDEX IF NOT EXISTS "DirectMessage_createdAt_idx" ON "DirectMessage"("createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "DirectMessage_senderPlayerId_clientMessageId_key" ON "DirectMessage"("senderPlayerId", "clientMessageId");

CREATE INDEX IF NOT EXISTS "PlayerBan_playerId_idx" ON "PlayerBan"("playerId");

CREATE INDEX IF NOT EXISTS "PlayerReport_targetPlayerId_status_idx" ON "PlayerReport"("targetPlayerId", "status");

CREATE INDEX IF NOT EXISTS "PlayerReport_reporterPlayerId_idx" ON "PlayerReport"("reporterPlayerId");

CREATE INDEX IF NOT EXISTS "PlayerReport_matchId_idx" ON "PlayerReport"("matchId");

DO $migration$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'direct_message_thread_playerAId_fkey' AND conrelid = '"direct_message_thread"'::regclass) THEN
        ALTER TABLE "direct_message_thread" ADD CONSTRAINT "direct_message_thread_playerAId_fkey" FOREIGN KEY ("playerAId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END;
$migration$;

DO $migration$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'direct_message_thread_playerBId_fkey' AND conrelid = '"direct_message_thread"'::regclass) THEN
        ALTER TABLE "direct_message_thread" ADD CONSTRAINT "direct_message_thread_playerBId_fkey" FOREIGN KEY ("playerBId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END;
$migration$;

DO $migration$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'direct_message_thread_lastMessageId_fkey' AND conrelid = '"direct_message_thread"'::regclass) THEN
        ALTER TABLE "direct_message_thread" ADD CONSTRAINT "direct_message_thread_lastMessageId_fkey" FOREIGN KEY ("lastMessageId") REFERENCES "DirectMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END;
$migration$;

DO $migration$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'fcm_token_playerId_fkey' AND conrelid = '"fcm_token"'::regclass) THEN
        ALTER TABLE "fcm_token" ADD CONSTRAINT "fcm_token_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END;
$migration$;

-- Reconstruct a thread from legacy messages without replacing existing thread state.
WITH pairs AS (
    SELECT "id", "receiverPlayerId", "createdAt", "readAt",
           LEAST("senderPlayerId" COLLATE "C", "receiverPlayerId" COLLATE "C") AS "playerAId",
           GREATEST("senderPlayerId" COLLATE "C", "receiverPlayerId" COLLATE "C") AS "playerBId"
    FROM "DirectMessage"
), last_messages AS (
    SELECT DISTINCT ON ("playerAId", "playerBId")
           "playerAId", "playerBId", "id", "createdAt"
    FROM pairs
    ORDER BY "playerAId", "playerBId", "createdAt" DESC, "id" DESC
), unread_counts AS (
    SELECT "playerAId", "playerBId",
           COUNT(*) FILTER (WHERE "readAt" IS NULL AND "receiverPlayerId" = "playerAId") AS "unreadCountA",
           COUNT(*) FILTER (WHERE "readAt" IS NULL AND "receiverPlayerId" = "playerBId") AS "unreadCountB"
    FROM pairs
    GROUP BY "playerAId", "playerBId"
)
INSERT INTO "direct_message_thread"
    ("playerAId", "playerBId", "lastMessageId", "lastMessageAt", "unreadCountA", "unreadCountB")
SELECT l."playerAId", l."playerBId", l."id", l."createdAt", u."unreadCountA", u."unreadCountB"
FROM last_messages l
JOIN unread_counts u USING ("playerAId", "playerBId")
ON CONFLICT ("playerAId", "playerBId") DO NOTHING;

COMMIT;
