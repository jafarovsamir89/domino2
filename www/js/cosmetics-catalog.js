/* Cosmetics art registry. Pricing and ownership come only from the active economy API. */
const tableCollections = Object.freeze({
    wood: Object.freeze({ az: 'Dülgər emalatxanası', en: 'Cabinetmaker', ru: 'Столярная мастерская' }),
    silk: Object.freeze({ az: 'Şəki ipəyi', en: 'Sheki Silk', ru: 'Шёлк Шеки' }),
    stone: Object.freeze({ az: 'Daş mozaikası', en: 'Stone Mosaic', ru: 'Каменная мозаика' }),
    leather: Object.freeze({ az: 'Dəri atelyesi', en: 'Leather Atelier', ru: 'Кожаное ателье' }),
    ceramic: Object.freeze({ az: 'Dulusçu emalatxanası', en: 'Pottery Workshop', ru: 'Гончарная мастерская' }),
    kilim: Object.freeze({ az: 'Kilim naxışları', en: 'Kilim Patterns', ru: 'Узоры килима' }),
    metal: Object.freeze({ az: 'Metal naxış ustasının emalatxanası', en: "Metalworker’s Workshop", ru: 'Мастерская чеканщика' })
});
const table = (key, art, collection, previewFocus, az, en, ru) => Object.freeze({
    key, assetUrl: '/assets/cosmetics/table/set-' + art + '.webp',
    collection: tableCollections[collection], previewFocus, names: Object.freeze({ az, en, ru })
});
// Display order is NOT an entitlement, price, or default identity. Keep historical keys.
export const CLUB_TABLES = Object.freeze([
    table('table_skin_05', '01-walnut', 'wood', 'center 95%', 'Qoz ağacı', 'Walnut', 'Орех'),
    table('table_skin_02', '01-smoked-oak', 'wood', 'center 3%', 'Hisə verilmiş palıd', 'Smoked Oak', 'Копчёный дуб'),
    table('table_skin_03', '01-mahogany', 'wood', 'center 50%', 'Qırmızı ağac', 'Mahogany', 'Красное дерево'),
    table('table_skin_07', '02-pomegranate', 'silk', 'center 94%', 'Nar bağı', 'Pomegranate Garden', 'Гранатовый сад'),
    table('table_skin_04', '02-indigo', 'silk', 'center 90%', 'İndiqo', 'Indigo', 'Индиго'),
    table('table_skin_default', '02-quince', 'silk', 'center 91%', 'Heyva', 'Quince', 'Айва'),
    // New art appears for sale only when its SKU exists in the active store payload.
    table('table_skin_set04_serpentine', '04-green-serpentine', 'stone', 'center 80%', 'Yaşıl serpentin', 'Green Serpentine', 'Зелёный змеевик'),
    table('table_skin_set05_saddle', '05-saddle-leather', 'leather', 'center 96%', 'Yəhər dərisi', 'Saddle Leather', 'Седельная кожа'),
    table('table_skin_set05_pine', '05-pine-suede', 'leather', 'center 91%', 'Şam rəngli zamşa', 'Pine Suede', 'Хвойная замша'),
    table('table_skin_set05_saffiano', '05-wine-saffiano', 'leather', 'center 53%', 'Şərab rəngli səftiyan', 'Wine Saffiano', 'Винный сафьян'),
    table('table_skin_set06_turquoise', '06-turquoise-rosette', 'ceramic', 'center 92%', 'Firuzəyi rozet', 'Turquoise Rosette', 'Бирюзовая розетка'),
    table('table_skin_set06_feather', '06-slip-feather', 'ceramic', 'center 79%', 'Anqob üzərində lələk', 'Feather in Slip', 'Перо в ангобе'),
    table('table_skin_set06_terracotta', '06-red-terracotta', 'ceramic', 'center 33%', 'Qırmızı terrakota', 'Red Terracotta', 'Красная терракота'),
    table('table_skin_set07_rosettes', '07-crimson-rosettes', 'kilim', 'center 94%', 'Al-qırmızı rozetlər', 'Crimson Rosettes', 'Алые розетки'),
    table('table_skin_set07_cedar', '07-woven-cedar', 'kilim', 'center 93%', 'Toxunmuş sidr', 'Woven Cedar', 'Тканый кедр'),
    table('table_skin_set07_steps', '07-copper-steps', 'kilim', 'center 89%', 'Mis pillələr', 'Copper Steps', 'Медные ступени'),
    table('table_skin_set08_bronze', '08-aged-bronze', 'metal', 'center 100%', 'Qədim bürünc', 'Aged Bronze', 'Старая бронза'),
    table('table_skin_set08_graphite', '08-graphite-steel', 'metal', 'center 19%', 'Qrafit polad', 'Graphite Steel', 'Графитовая сталь'),
    table('table_skin_set08_copper', '08-hammered-copper', 'metal', 'center 97%', 'Döymə mis', 'Hammered Copper', 'Чеканная медь')
]);
const tablesByKey = new Map(CLUB_TABLES.map((skin) => [skin.key, skin]));
export const tableArtFor = (key) => tablesByKey.get(key);
export const CLUB_TABLE_LEGACY = Object.freeze(['table_skin_06', 'table_skin_08', 'table_skin_09']);

const tileSet = (key, az, en, ru, m, hasMaterialPlate = true) => Object.freeze({
    key, names: Object.freeze({ az, en, ru }), material: Object.freeze(m), hasMaterialPlate
});
export const CLUB_TILE_SETS = Object.freeze([
    tileSet('tiles_default', 'Klassik', 'Classic', 'Классика', ['Sümük rəngi', 'Ivory finish', 'Слоновая кость']),
    tileSet('tiles_onyx', 'Oniks', 'Onyx', 'Оникс', ['Qara və qızılı', 'Charcoal and brass', 'Уголь и латунь']),
    tileSet('tiles_ocean', 'Xəzər', 'Caspian', 'Каспий', ['Tünd mavi mina', 'Deep blue enamel', 'Тёмно-синяя эмаль']),
    tileSet('tiles_travertine', 'Travertin', 'Travertine', 'Травертин', ['İsti daş tonu', 'Warm limestone', 'Тёплый камень']),
    tileSet('tiles_celadon', 'Seladon', 'Celadon', 'Селадон', ['Açıq yaşıl keramika', 'Pale green ceramic', 'Светло-зелёная керамика']),
    tileSet('tiles_garnet', 'Nar', 'Garnet', 'Гранат', ['Tünd qırmızı mina', 'Garnet enamel', 'Гранатовая эмаль']),
    tileSet('tiles_amethyst', 'Ametist', 'Amethyst', 'Аметист', ['Tünd bənövşəyi', 'Dark violet', 'Тёмно-фиолетовый']),
    tileSet('tiles_amber', 'Kəhrəba', 'Amber', 'Янтарь', ['Bal rəngli qatran', 'Honey resin', 'Медовая смола']),
    tileSet("tiles_walnut", "Qoz ağacı", "Walnut", "Орех", ["Qoz ağacı, açıq rəngli naxış", "Walnut grain, ivory inlay", "Волокна ореха, светлая инкрустация"], true),
    tileSet("tiles_satin", "Mat polad", "Satin Steel", "Матовая сталь", ["Fırçalanmış polad və tünd mina", "Brushed steel with dark inlay", "Шлифованная сталь, тёмная инкрустация"], true),
    tileSet("tiles_terrazzo", "Mozaika daşı", "Pressed Terrazzo", "Терраццо", ["Açıq rəngli daş və xırda qırıntılar", "Pale stone with small aggregate", "Светлый камень с мелкой крошкой"], true),
    tileSet("tiles_micarta", "Kətan qatları", "Linen Micarta", "Льняная микарта", ["Zeytun rəngli laylı kətan", "Olive linen laminate", "Оливковый слоистый лён"], true)
]);
const tilesByKey = new Map(CLUB_TILE_SETS.map((skin) => [skin.key, skin]));
export const tileSkinArtFor = (key) => tilesByKey.get(key);
export const isEquippableTileSkin = (key) => key !== 'tiles_default' && tilesByKey.has(key);
