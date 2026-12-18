import { expect, test } from "@playwright/test";

const studio = process.env.DOMINO_STUDIO_DEMO_QA === "1";
const tableKeys = ["table_skin_default", "table_skin_02", "table_skin_03", "table_skin_05", "table_skin_04", "table_skin_07"];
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
    const unexpected = await launch(page);
    await selectCategory(page, "table");
    await expect(shelf(page).getByRole("article")).toHaveCount(6);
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
    expect(art.every(a => a.asset.includes("/club-") && a.width > 0)).toBe(true);
    expect(new Set(art.map(a => a.asset)).size).toBe(6);
    await expect(action(page, tableKeys[0])).toBeDisabled();
    await page.screenshot({ path: info.outputPath("06-club-tables-320.png") });
    let balance = 25000;
    for (const key of tableKeys.slice(1)) {
        await action(page, key).click();
        await page.locator("#cosmetic-fitting-confirm").click();
        await expect(skin(page, key)).toHaveClass(/is-owned/);
        await assertBalance(page, balance -= 1500);
        await action(page, key).click();
        await expect(skin(page, key)).toHaveClass(/is-selected/);
        await expect(action(page, key)).toBeDisabled();
    }
    await action(page, tableKeys[0]).click();
    await expect(skin(page, tableKeys[0])).toHaveClass(/is-selected/);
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
    expect(paintedGame).toMatch(/^linear-gradient\(/);
    expect(paintedGame).not.toMatch(/radial-gradient/);
    expect(paintedGame).toMatch(/club-walnut\.svg/);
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
    await expect(shelf(page).getByRole("article")).toHaveCount(6);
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

test('four craft materials: outlined faces, decoded backs and a single confirmed in-game material', async({page},info)=>{
    test.skip(!studio,'Local Studio only');
    await page.setViewportSize({width:320,height:720});
    await page.emulateMedia({reducedMotion:'reduce'});
    const leaks=await launch(page);await selectCategory(page,'tile');
    const signatures=[];
    for (const [key,price] of [['tiles_walnut',800],['tiles_satin',900],['tiles_terrazzo',1050],['tiles_micarta',1150]]) {
        await skin(page,key).locator('.cosmetic-try').click();
        const dialog=page.locator('#cosmetic-fitting');
        signatures.push(await dialog.locator('.craft-back-sample').evaluate(async el=>{
            const css=getComputedStyle(el),img=new Image();
            img.src=css.backgroundImage.slice(5,-2);await img.decode();
            return [img.src,css.getPropertyValue('--domino-set-heel').trim(),css.borderRadius,img.naturalWidth];
        }));
        expect(signatures.at(-1)[3]).toBe(84);
        await expect(dialog.locator('.tile')).toHaveCount(3);
        await page.screenshot({path:info.outputPath(key+'-fitting.png')});
        await assertBalance(page,25000);
        if(key==='tiles_micarta') {
            await dialog.locator('#cosmetic-fitting-confirm').click();await assertBalance(page,25000-price);
            await action(page,key).click(); await expect(page.locator('html')).toHaveAttribute('data-domino-tile-skin',key);
        } else {
            await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);
        }
    }
    expect(new Set(signatures.map(r=>r[0])).size).toBe(4);
    expect(new Set(signatures.map(r=>r[1])).size).toBe(4);
    await page.locator('#cosmetics-shop-modal-close').click();await page.getByTestId('guest-play').click();
    await expect(page.locator('#player-hand .tile').first()).toBeVisible();
    expect(await page.locator('#player-hand .tile').first().evaluate(el=>getComputedStyle(el).borderRadius)).toBe('3px');
    await expect.poll(()=>page.evaluate(()=>game.renderer?._konvaBoardRenderer?.metrics?.tileHeel)).toBe('#ad9470');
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
