import { expect, test } from "@playwright/test";

const studio = process.env.DOMINO_STUDIO_DEMO_QA === "1";
const tableKeys = ["table_skin_05", "table_skin_02", "table_skin_03", "table_skin_07", "table_skin_04", "table_skin_default", "table_skin_set04_serpentine", "table_skin_set05_saddle", "table_skin_set05_pine", "table_skin_set05_saffiano", "table_skin_set06_turquoise", "table_skin_set06_feather", "table_skin_set06_terracotta", "table_skin_set07_rosettes", "table_skin_set07_cedar", "table_skin_set07_steps", "table_skin_set08_bronze", "table_skin_set08_graphite", "table_skin_set08_copper"];
const tileKeys = ["tiles_default", "tiles_onyx", "tiles_ocean", "tiles_travertine", "tiles_celadon", "tiles_garnet", "tiles_amethyst", "tiles_amber", "tiles_walnut", "tiles_satin", "tiles_terrazzo", "tiles_micarta"];

const shelf = (page) => page.locator("#cosmetics-shop-table-skins-grid");
const skin = (page, key) => shelf(page).locator(`article[data-skin-key="${key}"]`);
const action = (page, key) => skin(page, key).locator(".table-skin-action");
const caption = (page, key) => skin(page, key).locator(".table-skin-title");
const assertBalance = (page, value) => expect.poll(async () => Number(
    (await page.locator("#cosmetics-shop-balance-value").textContent()).replace(/\D/g, "")
)).toBe(value);

const selectCategory = async (page, category) => {
    const tab = page.locator(`[data-cosmetic-category="${category}"]`);
    await tab.click();
    await expect(tab).toHaveAttribute("aria-pressed", "true");
    await expect(shelf(page)).toHaveAttribute("data-cosmetic-shelf", category);
};
const luminance = hex => hex.slice(1).match(/../g)
    .map(c => Number.parseInt(c, 16) / 255)
    .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    .reduce((total, c, i) => total + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (first, second) => {
    const a = luminance(first), b = luminance(second);
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
};

async function launch(page, { upgraded = false } = {}) {
    const url = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
        throw Error("Run only against the local Studio bundle");
    }
    const unexpected = [];
    await page.context().route("**/*", (route) => {
        const target = new URL(route.request().url());
        if (target.origin === url.origin && !target.pathname.startsWith("/__studio/api")) return route.continue();
        unexpected.push(target.href);
        return route.abort("blockedbyclient");
    });
    if (upgraded) await page.addInitScript(() => {
        const key = "domino-studio-demo-v1";
        if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({
            balance: 23050, owned: ["table_skin_08", "tiles_onyx"], tableSkinKey: "table_skin_08",
            tileSkinKey: "tiles_onyx", inventory: { gift_001: 2, gift_004: 1 }, history: [], ledgerSequence: 0, name: "Upgraded Tester"
        }));
    });
    await page.goto(url.origin + "/index.html");
    const login = page.locator("#studio-tester-login");
    if (await login.isVisible()) await login.click();
    await page.waitForFunction(() => window.game?.accountOnline && window.game?.authResolved);
    await page.locator("#start-cosmetics-shop-btn").click();
    return unexpected;
}

test("Studio product shelf: all table and domino styles, buy/equip every card, contrast and actual Konva match", async ({ page }, info) => {
    test.skip(!studio, "opt-in test for the offline Studio bundle");
    test.setTimeout(120000);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    // Budget only this exhaustive test for every table and tile, not the starter wallet.
    const testBudget = 45000;
    await page.addInitScript(balance => {
        const key = 'domino-studio-demo-v1';
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
            balance, owned: [], tableSkinKey: null, tileSkinKey: null,
            inventory: {}, history: [], ledgerSequence: 0, name: 'Catalog Tester'
        }));
    }, testBudget);
    const unexpected = await launch(page);
    await selectCategory(page, "table");
    await expect(shelf(page).getByRole("article")).toHaveCount(tableKeys.length);
    expect(await shelf(page).locator("article").evaluateAll(cards => cards.map(c => c.dataset.skinKey))).toEqual(tableKeys);
    await expect(caption(page, "table_skin_02")).not.toContainText("Midnight Carbon");
    const art = await shelf(page).locator(".shop-table-preview").evaluateAll(async nodes => {
        const assets = [];
        for (const node of nodes) {
            const asset = node.style.backgroundImage.slice(5, -2);
            const img = new Image();
            img.src = asset;
            await img.decode();
            assets.push({ asset, width: img.naturalWidth });
        }
        return assets;
    });
    expect(art.every(a => /\/set-0[1245678]-[a-z-]+\.webp$/.test(a.asset) && a.width >= 480)).toBe(true);
    expect(new Set(art.map(a => a.asset)).size).toBe(tableKeys.length);
    await expect(action(page, 'table_skin_default')).toBeDisabled();
    await page.screenshot({ path: info.outputPath("06-club-tables-320.png") });
    let balance = testBudget;
    for (const key of tableKeys.filter(key => key !== 'table_skin_default')) {
        await action(page, key).click();
        await page.locator("#cosmetic-fitting-confirm").click();
        await expect(skin(page, key)).toHaveClass(/is-owned/);
        await assertBalance(page, balance -= 1500);
        await action(page, key).click();
        await expect(skin(page, key)).toHaveClass(/is-selected/);
        await expect(action(page, key)).toBeDisabled();
    }
    await action(page, 'table_skin_default').click();
    await expect(skin(page, 'table_skin_default')).toHaveClass(/is-selected/);
    await action(page, "table_skin_05").click();
    await expect(skin(page, "table_skin_05")).toHaveClass(/is-selected/);
    await selectCategory(page, "tile");
    await expect(shelf(page).getByRole("article")).toHaveCount(tileKeys.length);
    expect(await shelf(page).locator("article").evaluateAll(cards => cards.map(c => c.dataset.skinKey))).toEqual(tileKeys);
    const palettes = await shelf(page).locator(".tile-set-preview").evaluateAll(views => views.map(v => {
        const view = v.getBoundingClientRect(), colors = getComputedStyle(v);
        const tiles = [...v.querySelectorAll(".tile")];
        return {
            faces: ["--domino-set-fill", "--domino-set-highlight"].map(key => colors.getPropertyValue(key).trim()),
            pip: colors.getPropertyValue("--domino-set-pip").trim(),
            pipCounts: tiles.map(tile => tile.querySelectorAll(".pip:not(.hidden)").length),
            fullyVisible: tiles.every(tile => {
                const rect = tile.getBoundingClientRect();
                return rect.left >= view.left && rect.right <= view.right;
            })
        };
    }));
    expect(new Set(palettes.map(p => p.faces[0])).size).toBe(tileKeys.length);
    for (const p of palettes) {
        expect(p.fullyVisible).toBe(true);
        expect(p.pipCounts).toEqual([8, 8]); // Both samples must show all 8 dots.
        expect(Math.min(...p.faces.map(face => contrast(p.pip, face)))).toBeGreaterThan(4.5);
    }
    await page.screenshot({ path: info.outputPath("07-domino-sets-320.png") });
    const paid = [450, 600, 750, 850, 950, 1100, 1250, 800, 900, 1050, 1150];
    for (const [i, key] of tileKeys.slice(1).entries()) {
        await action(page, key).click();
        await page.locator("#cosmetic-fitting-confirm").click();
        await expect(skin(page, key)).toHaveClass(/is-owned/);
        await assertBalance(page, balance -= paid[i]);
        await action(page, key).click();
        await expect(skin(page, key)).toHaveClass(/is-selected/);
        await expect(page.locator("html")).toHaveAttribute("data-domino-tile-skin", key);
    }
    await action(page, tileKeys[0]).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-domino-tile-skin", /./);
    await action(page, "tiles_celadon").click();
    await expect(page.locator("html")).toHaveAttribute("data-domino-tile-skin", "tiles_celadon");
    await page.locator("#cosmetics-shop-modal-close").click();
    await page.getByTestId("guest-play").click();
    await expect(page.locator("#game-screen")).toHaveClass(/active/);
    await expect(page.locator("#player-hand .tile").first()).toBeVisible();
    expect(await page.locator("#player-hand .tile .pip:not(.hidden)").first().evaluate(pip => getComputedStyle(pip).backgroundColor)).toBe("rgb(23, 59, 49)");
    await expect(page.locator("#board-container canvas").first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.game?.renderer?._konvaBoardRenderer?.metrics?.pipFill)).toBe("#173b31");
    const paintedGame = await page.locator("#game-screen").evaluate(el => getComputedStyle(el).backgroundImage);
    const expectedWalnut = new URL('/assets/cosmetics/table/set-01-walnut.webp', page.url()).href;
    expect(paintedGame).toBe(`url("${expectedWalnut}")`);
    const playable = '#player-hand .tile.playable:not([aria-disabled="true"])';
    await page.waitForFunction(selector => window.game?.board?.nodes?.length ||
        (!window.game?.isInputBlockedByStage() && window.game?.currentPlayer === window.game?.humanPlayerIndex && document.querySelector(selector)), playable);
    const opening = await page.evaluate(() => ({
        hasTile: window.game.board.nodes.length > 0,
        required: window.game.openingRequiredTileId || ''
    }));
    if (!opening.hasTile) {
        const tile = opening.required ? `${playable}[data-tile-id=${JSON.stringify(opening.required)}]` : playable;
        await page.locator(tile).first().press('Enter');
    }
    await page.waitForFunction(() => window.game?.board?.nodes?.length > 0);
    await page.screenshot({ path: info.outputPath("08-celadon-walnut-match-320.png") });
    expect(unexpected).toEqual([]);
});

test("Studio upgrade wallet: fresh shelf plus legacy ownership and persisted equip", async ({ page }) => {
    test.skip(!studio, "opt-in test for the offline Studio bundle");
    test.setTimeout(45000);
    await page.setViewportSize({ width: 390, height: 844 });
    const unexpected = await launch(page, { upgraded: true });
    await expect(shelf(page).getByRole("article")).toHaveCount(tableKeys.length);
    await expect(skin(page, "table_skin_08")).toHaveCount(0);
    await expect(page.locator("#game-screen")).toHaveAttribute("style", /table_skin_08\.webp/);
    await assertBalance(page, 23050);
    await selectCategory(page, "tile");
    await expect(skin(page, "tiles_onyx")).toHaveClass(/is-selected/);
    await action(page, "tiles_celadon").click();
    await page.locator("#cosmetic-fitting-confirm").click();
    await expect(skin(page, "tiles_celadon")).toHaveClass(/is-owned/);
    await assertBalance(page, 22200);
    await action(page, "tiles_celadon").click();
    await page.reload();
    await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
    await page.locator("#start-cosmetics-shop-btn").click();
    await selectCategory(page, "tile");
    await expect(page.locator("html")).toHaveAttribute("data-domino-tile-skin", "tiles_celadon");
    await expect(skin(page, "tiles_onyx")).toHaveClass(/is-owned/);
    await expect(skin(page, "tiles_celadon")).toHaveClass(/is-selected/);
    await assertBalance(page, 22200);
    expect(unexpected).toEqual([]);
});

test('try-on is reversible; only explicit confirmation spends coins and equip is separate', async({page}, info)=>{
    test.skip(!studio, 'Local Studio only');
    await page.setViewportSize({width:320,height:640});
    const leaks=await launch(page);
    await selectCategory(page,'tile');
    const onyx=skin(page,'tiles_onyx');
    await onyx.locator('.cosmetic-try').click();
    const dialog=page.locator('#cosmetic-fitting');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('.cosmetic-fitting-stage .tile')).toHaveCount(3);
    await expect(dialog).toContainText('450');
    await page.screenshot({path:info.outputPath('fitting-table-320.png')});
    await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
    await expect(onyx.locator('.cosmetic-try')).toBeFocused();
    await assertBalance(page,25000);
    await expect(page.locator('html')).not.toHaveAttribute('data-domino-tile-skin', 'tiles_onyx');
    await action(page,'tiles_onyx').click(); await assertBalance(page,25000);
    await page.locator('#cosmetic-fitting-confirm').click();
    await assertBalance(page,24550);
    await expect(onyx).toHaveClass(/is-owned/);
    await expect(page.locator('html')).not.toHaveAttribute('data-domino-tile-skin','tiles_onyx');
    await action(page,'tiles_onyx').click();
    await expect(page.locator('html')).toHaveAttribute('data-domino-tile-skin','tiles_onyx');
    expect(leaks).toEqual([]);
});

test('four craft materials: same artwork in tray, fitting, hand, and both boards after a cold start', async({page},info)=>{
    test.skip(!studio,'Local Studio only');
    await page.setViewportSize({width:320,height:720});
    await page.emulateMedia({reducedMotion:'reduce'});
    const leaks=await launch(page);await selectCategory(page,'tile');
    const signatures=[];
    for (const [key,price] of [['tiles_walnut',800],['tiles_satin',900],['tiles_terrazzo',1050],['tiles_micarta',1150]]) {
        const card = skin(page, key);
        const tray = card.locator('.craft-shelf-preview');
        const imageUrl = (el) => getComputedStyle(el).backgroundImage;
        await expect(tray.locator('.craft-back-sample')).toBeVisible();
        await card.locator('.cosmetic-try').click();
        const dialog = page.locator('#cosmetic-fitting');
        const front = dialog.locator('.cosmetic-fitting-stage .tile');
        const back = dialog.locator('.craft-back-sample');
        expect(await back.evaluate(imageUrl)).toBe(await tray.locator('.craft-back-sample').evaluate(imageUrl));
        expect(await front.first().evaluate(imageUrl)).toBe(await tray.locator('.tile').first().evaluate(imageUrl));
        signatures.push(await front.first().evaluate(async el => {
            const get = (element) => getComputedStyle(element).backgroundImage.slice(5, -2);
            const sources = [get(el), get(el.closest('dialog').querySelector('.craft-back-sample'))];
            const sizes = await Promise.all(sources.map(async src => {
                const image = new Image();
                image.src = src;
                await image.decode();
                return image.naturalWidth;
            }));
            return { sources, sizes };
        }));
        expect(signatures.at(-1).sizes).toEqual([84, 84]);
        expect(await front.evaluateAll(tiles => tiles.map(tile => [...tile.querySelectorAll('.tile-half')]
            .map(half => half.querySelectorAll('.pip:not(.hidden)').length)))).toEqual([[0, 6], [6, 4], [4, 4]]);
        await page.screenshot({path:info.outputPath(key+'-fitting.png')});
        await assertBalance(page,25000);
        if(key==='tiles_micarta') {
            await dialog.locator('#cosmetic-fitting-confirm').click();await assertBalance(page,25000-price);
            await action(page,key).click(); await expect(page.locator('html')).toHaveAttribute('data-domino-tile-skin',key);
        } else {
            await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
        }
    }
    expect(new Set(signatures.flatMap(r => r.sources)).size).toBe(8);
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL).origin;
    for (const konva of [true, false]) {
        await page.goto(origin + '/index.html?konvaBoard=' + Number(konva));
        await expect(page.locator('html')).toHaveAttribute('data-domino-tile-skin', 'tiles_micarta');
        const entry = konva ? page.getByTestId('guest-play') : page.locator('#resume-session-btn');
        await entry.click();
        const hand = page.locator('#player-hand .tile').first();
        await expect(hand).toBeVisible();
        expect(await hand.evaluate(el => getComputedStyle(el).borderRadius)).toBe('3px');
        expect(await hand.evaluate(el => getComputedStyle(el).backgroundImage)).toContain('micarta-face.svg');
        await page.evaluate(async () => {
            const g = window.game, { Tile } = await import('/js/model.js');
            ++g._turnCycleId;
            clearTimeout(g._firstTurnTimeout); clearTimeout(g._aiTurnTimeout);
            g.clearTurnTimers(); g.clearRoundStage(); g.clearNextDealAdvanceTimeout();
            Object.assign(g, { currentPlayer: g.humanPlayerIndex, ais: [], gameActive: true,
                roundOver: false, matchOver: false, turnInProgress: false,
                lastMoveRevealPending: false, openingRequiredTileId: '', selectedTileIndex: -1,
                board: new g.board.constructor() });
            g.board.placeFirst(new Tile(4, 6));
            g.board.placeTile(new Tile(1, 4), g.board.openEnds.findIndex(e => e.value === 4));
            g.hands[g.humanPlayerIndex] = [new Tile(1, 6), new Tile(0, 0), new Tile(6, 6)];
            g.renderState();
        });
        if (konva) {
            // Confirm that the face and heel are actually painted, not only decoded.
            await expect.poll(() => page.evaluate(() => {
                const renderer = game.renderer._konvaBoardRenderer;
                const tile = renderer?.tileGroupsById.values().next().value?.tile;
                if (!tile || !tile.getAttr('materialPlate')) return null;
                const canvas = renderer.layer.getCanvas(), context = canvas.getContext()._context;
                const ratio = canvas.getPixelRatio(), transform = tile.getAbsoluteTransform();
                const x = tile.width() * .70, y = tile.height();
                const read = fraction => {
                    const at = transform.point({ x, y: y * fraction });
                    return [...context.getImageData(Math.floor(at.x * ratio), Math.floor(at.y * ratio), 1, 1).data];
                };
                return { faceOpaque: read(.55)[3] === 255, heelOpaque: read(.93)[3] === 255,
                    differentMaterialEdge: read(.55).slice(0, 3).join() !== read(.93).slice(0, 3).join() };
            })).toEqual({ faceOpaque: true, heelOpaque: true, differentMaterialEdge: true });
        } else {
            const placed = page.locator('#board-container .board-layout .tile').first();
            await expect(placed).toBeVisible();
            expect(await placed.evaluate(el => getComputedStyle(el).backgroundImage)).toContain('micarta-face.svg');
        }
        await page.locator('#player-hand .tile.playable').first().click();
        await page.locator('#arrow-overlay .board-end-marker').first().click();
        await expect.poll(() => page.evaluate(() => game.board.nodes.length)).toBe(3);
    }
    expect(leaks).toEqual([]);
});

test('A confirmed virtual purchase still appears if the response is lost, without submitting it again', async({page})=>{
    test.skip(!studio,'Local Studio only');
    await page.setViewportSize({width:320,height:640});
    const leaks=await launch(page);
    await page.evaluate(()=>{
        const account=game.account, original=account.platformRequest.bind(account);
        window.lostCosmeticPosts=[];
        account.platformRequest=async (path,options)=>{
            const result=await original(path,options);
            if (/^\/economy\/cosmetics\/(?:tile|table)-skins\/purchase$/.test(path)) {
                window.lostCosmeticPosts.push([path,result.totalCost]);
                throw Error('Synthetic loss after committed purchase');
            }
            return result;
        };
    });
    for (const [shelfName,key] of [['tile','tiles_onyx'],['table','table_skin_02']]) {
        await selectCategory(page,shelfName);
        const confirm=page.locator('#cosmetic-fitting-confirm');
        await action(page,key).click();await expect(confirm).toBeVisible();await confirm.click();
        await expect(skin(page,key)).toHaveClass(/is-owned/);
        await expect(skin(page,key)).not.toHaveClass(/is-selected/);
        await expect(page.locator('#cosmetics-shop-status')).not.toContainText('Не удалось');
    }
    const posts=await page.evaluate(()=>window.lostCosmeticPosts);
    expect(posts).toHaveLength(2);
    await assertBalance(page,25000-posts.reduce((sum, [,price])=>sum+price,0));
    await page.reload();
    await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
    await page.locator('#start-cosmetics-shop-btn').click();
    await expect(skin(page,'table_skin_02')).toHaveClass(/is-owned/);
    await selectCategory(page,'tile');
    await expect(skin(page,'tiles_onyx')).toHaveClass(/is-owned/);
    expect(leaks).toEqual([]);
});

test('On a zero-coin test wallet, preview and cancel remain available but no paid mutation is submitted', async({page})=>{
    test.skip(!studio,'Local Studio only');
    await page.setViewportSize({width:320,height:640});
    await page.addInitScript(()=>{
        const key='domino-studio-demo-v1';
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
            balance:0,owned:[],tableSkinKey:null,tileSkinKey:null,inventory:{},history:[],ledgerSequence:0,name:'Empty Studio Wallet'
        }));
    });
    const leaks=await launch(page);
    await selectCategory(page,'tile');
    await assertBalance(page,0);
    const onyx=skin(page,'tiles_onyx');
    await expect(onyx).toContainText('Недостаточно монет');
    await expect(action(page,'tiles_onyx')).toBeDisabled();
    await onyx.locator('.cosmetic-try').click();
    await expect(page.locator('#cosmetic-fitting-confirm')).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(onyx.locator('.cosmetic-try')).toBeFocused();
    await page.locator('#cosmetics-gifts-open').click();
    await page.locator('[data-gift-key="gift_003"]').click();
    await expect(page.locator('#gift-preview-still')).toBeEnabled();
    await expect(page.locator('#gift-confirm-send')).toBeDisabled();
    await expect(page.locator('.gift-confirm')).toContainText('Недостаточно монет');
    await page.keyboard.press('Escape');
    const model=await page.evaluate(()=>JSON.parse(localStorage.getItem('domino-studio-demo-v1')));
    expect([model.balance,model.owned.length,model.history.length]).toEqual([0,0,0]);
    expect(leaks).toEqual([]);
});
