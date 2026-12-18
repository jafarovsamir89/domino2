BEGIN;

-- Provision virtual-coin offers only on first creation. Never re-enable or
-- reprice a product an operator has already configured.
WITH cosmetic("key", "name", "description", "coinCost") AS (
    VALUES
        ('tiles_travertine', 'Travertine', 'Warm limestone dominoes with dark pips.', 750),
        ('tiles_celadon', 'Celadon', 'Pale green ceramic with dark pips.', 850),
        ('tiles_garnet', 'Garnet', 'Garnet enamel with light pips.', 950),
        ('tiles_amethyst', 'Amethyst', 'Dark violet with light pips.', 1100),
        ('tiles_amber', 'Amber', 'Honey resin with dark pips.', 1250)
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
