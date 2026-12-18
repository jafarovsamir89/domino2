BEGIN;

ALTER TABLE "Player" ADD COLUMN IF NOT EXISTS "tileSkinKey" TEXT;

-- Provision virtual-coin offers only on first creation. Never re-enable or
-- reprice a product an operator has already configured.
WITH cosmetic("key", "name", "description", "coinCost") AS (
    VALUES
        ('tiles_onyx', 'Baku Onyx', 'Black dominoes with pale pips and gold trim.', 450),
        ('tiles_ocean', 'Caspian Ocean', 'Ocean-blue dominoes with bright pips.', 600)
), added AS (
    INSERT INTO "CatalogProduct" ("id", "key", "name", "description", "isActive", "updatedAt")
    SELECT 'domino_cosmetic_' || "key", "key", "name", "description", TRUE, CURRENT_TIMESTAMP
    FROM cosmetic
    ON CONFLICT ("key") DO NOTHING
    RETURNING "id", "key"
)
INSERT INTO "CatalogPrice" ("id", "productId", "currency", "amountMinor", "isActive")
SELECT added."id" || '_coin', added."id", 'COIN', cosmetic."coinCost", TRUE
FROM added JOIN cosmetic USING ("key");

COMMIT;
