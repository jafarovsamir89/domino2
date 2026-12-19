/* Studio's virtual economy is deliberately separate from the release prices. */
import { CLUB_TABLES, CLUB_TABLE_LEGACY, CLUB_TILE_SETS } from '../../js/cosmetics-catalog.js';

const priced = (key, name, price, assetUrl = null) =>
    ({ key, name, price, assetUrl, isActive: true });
const tilePrices = [0, 450, 600, 750, 850, 950, 1100, 1250, 800, 900, 1050, 1150];
const defaultTable = 'table_skin_default';
const legacyNames = ['Ivory Marble', 'Obsidian Glass', 'Golden Oasis'];
const studioCatalog = {
    tables: [
        ...CLUB_TABLES.map((skin) => priced(skin.key, skin.names.en, skin.key === defaultTable ? 0 : 1500, skin.assetUrl)),
        ...CLUB_TABLE_LEGACY.map((key, i) => ({
            ...priced(key, legacyNames[i], 1500, '/assets/cosmetics/table/' + key + '.webp'),
            legacy: true
        }))
    ],
    tiles: CLUB_TILE_SETS.map((skin, i) => priced(skin.key, skin.names.en, tilePrices[i]))
};
if (Object.values(studioCatalog).some(list => list.some(skin => !Number.isSafeInteger(skin.price)))) {
    throw new Error('Missing Studio virtual cosmetic price');
}
export const studioCatalogSource = 'window.DominoStudioCosmetics = ' + JSON.stringify(studioCatalog) + ';\n';
