-- Deliberately no seed and no relation to a User or Player.
CREATE TABLE "CasualBotProfile" (
    "id" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "isBot" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "CasualBotProfile_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "CasualBotProfile_is_bot_check" CHECK ("isBot" = true)
);
