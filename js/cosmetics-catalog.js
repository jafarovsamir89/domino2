/* Cosmetics art registry. Pricing and ownership come only from the active economy API. */
const clubArt = (name) => '/assets/cosmetics/table/club-' + name + '.svg';
const table = (key, art, az, en, ru) => Object.freeze({
    key, assetUrl: clubArt(art), names: Object.freeze({ az, en, ru })
});

export const CLUB_TABLES = Object.freeze([
    table('table_skin_default', 'olive', 'Zeytun', 'Olive Baize', 'Оливковое сукно'),
    table('table_skin_02', 'slate', 'Qrafit', 'Graphite Slate', 'Графитовый сланец'),
    table('table_skin_03', 'emerald', 'Zümrüd', 'Emerald Felt', 'Изумрудное сукно'),
    table('table_skin_05', 'walnut', 'Qoz ağacı', 'Walnut', 'Орех'),
    table('table_skin_04', 'caspian', 'Xəzər mavisi', 'Caspian Blue', 'Каспийский синий'),
    table('table_skin_07', 'claret', 'Nar', 'Claret', 'Гранатовое сукно')
]);
const tablesByKey = new Map(CLUB_TABLES.map((skin) => [skin.key, skin]));
export const tableArtFor = (key) => tablesByKey.get(key);
export const CLUB_TABLE_LEGACY = Object.freeze(['table_skin_06', 'table_skin_08', 'table_skin_09']);

const tileSet = (key, az, en, ru, m) => Object.freeze({
    key, names: Object.freeze({ az, en, ru }), material: Object.freeze(m)
});
export const CLUB_TILE_SETS = Object.freeze([
    tileSet('tiles_default', 'Klassik', 'Classic', 'Классика', ['Sümük rəngi', 'Ivory finish', 'Слоновая кость']),
    tileSet('tiles_onyx', 'Oniks', 'Onyx', 'Оникс', ['Qara və qızılı', 'Charcoal and brass', 'Уголь и латунь']),
    tileSet('tiles_ocean', 'Xəzər', 'Caspian', 'Каспий', ['Tünd mavi mina', 'Deep blue enamel', 'Тёмно-синяя эмаль']),
    tileSet('tiles_travertine', 'Travertin', 'Travertine', 'Травертин', ['İsti daş tonu', 'Warm limestone', 'Тёплый камень']),
    tileSet('tiles_celadon', 'Seladon', 'Celadon', 'Селадон', ['Açıq yaşıl keramika', 'Pale green ceramic', 'Светло-зелёная керамика']),
    tileSet('tiles_garnet', 'Nar', 'Garnet', 'Гранат', ['Tünd qırmızı mina', 'Garnet enamel', 'Гранатовая эмаль']),
    tileSet('tiles_amethyst', 'Ametist', 'Amethyst', 'Аметист', ['Tünd bənövşəyi', 'Dark violet', 'Тёмно-фиолетовый']),
    tileSet('tiles_amber', 'Kəhrəba', 'Amber', 'Янтарь', ['Bal rəngli qatran', 'Honey resin', 'Медовая смола'])
]);
const tilesByKey = new Map(CLUB_TILE_SETS.map((skin) => [skin.key, skin]));
export const tileSkinArtFor = (key) => tilesByKey.get(key);
export const isEquippableTileSkin = (key) => key !== 'tiles_default' && tilesByKey.has(key);
