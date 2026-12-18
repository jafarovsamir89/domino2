-- A receipt commits or rolls back with the gift, its inbox row and the debit.
CREATE TABLE "GiftSendReceipt" (
  "senderPlayerId" TEXT NOT NULL REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "operationId" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "result" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("senderPlayerId", "operationId")
);
