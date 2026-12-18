import { expect, test } from '@playwright/test';
import { studioVersion } from '../scripts/studio-demo/version.mjs';

test.use({viewport:{width:320,height:712},hasTouch:true,isMobile:true});
test.beforeEach(async ({page}) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'requires isolated Studio bundle');
    const url = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    expect(['localhost','127.0.0.1','[::1]']).toContain(url.hostname);
    await page.context().route('**/*', route =>
        new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort());
    await page.addInitScript(() => sessionStorage.setItem('dominoSplashShown', '1'));
    await page.goto(url.origin + '/index.html');
    await Promise.all([
        page.waitForNavigation({waitUntil:'domcontentloaded'}),
        page.locator('#studio-tester-login').tap()
    ]);
    await expect(page.locator('#open-leaderboard-btn')).toBeVisible({timeout:15000});
});

test('paid providers stay disabled and tester sees exact artifact version in profile settings', async ({page}) => {
    await page.locator('#account-btn').tap();
    await page.locator('[data-profile-tab="settings"]').tap();
    const {name,code} = studioVersion(process.env.DOMINO_STUDIO_RELEASE_TEST_CODE);
    await expect(page.locator('#studio-demo-status h3')).toHaveText('Тестовый режим · ' + name + ' (' + code + ')');
    await page.locator('#account-modal-close').tap();
    await page.locator('#start-coin-shop-btn').tap();
    await expect(page.locator('#coin-shop-modal')).toBeVisible();
    await expect(page.locator('#coin-shop-video-btn')).toBeHidden();
    await expect(page.locator('#coin-shop-packs-grid button')).toHaveCount(0);
    await expect(page.locator('#coin-shop-footnote')).toBeVisible();
    const details = page.locator('#studio-coin-capabilities');
    await details.locator('summary').tap();
    await expect(details.locator('[data-capability-state="test-only"]')).toContainText('на этом устройстве');
    await expect(details.locator('[data-capability-state="disabled"]')).toContainText('Деньги не списываются');
    await expect(details.locator('[data-capability-state="unavailable"]')).toContainText('нет рекламного сервиса');
    await expect(details.locator('button,a')).toHaveCount(0);
    const state = await page.evaluate(async () => {
        const app = window.game;
        const reward = await app.showRewardedAdForDailyBonus();
        return {flags:window.DOMINO_MONETIZATION_FLAGS,provider:app.getDailyBonusRewardedAdProvider(),
            started:reward.started,completed:reward.completed};
    });
    expect(state).toEqual({flags:{adsEnabled:false,billingEnabled:false},provider:null,started:false,completed:false});
});

test('standings explain all scopes, preserve empty vs retry, and whole row opens a sample player', async ({page}) => {
    await page.locator('#open-leaderboard-btn').tap();
    const list = page.locator('#leaderboard-list');
    const desc = page.locator('#leaderboard-modal-desc');
    const scope = name => page.locator('[data-leaderboard-scope="' + name + '"]');
    const mode = name => page.locator('[data-leaderboard-mode="' + name + '"]');
    await expect(page.locator('#studio-rank-sample')).toContainText('тестовые');
    await expect(desc).toContainText('10');
    await expect(list.locator('.leaderboard-name-btn')).toHaveText(['Leyla Demo']);
    await list.locator('.leaderboard-rank').first().scrollIntoViewIfNeeded();
    const rankRect = await list.locator('.leaderboard-rank').first().boundingBox();
    await page.touchscreen.tap(rankRect.x + rankRect.width/2, rankRect.y + rankRect.height/2);
    await expect(page.locator('#player-profile-name')).toHaveText('Leyla Demo');
    await page.locator('#player-profile-modal-close').tap();
    await scope('weekly').tap();
    await expect(desc).toContainText('последние 7 дней');
    await expect(list).toContainText(/\+6/);
    await expect(list).toContainText(/-8/);
    await mode('classic101').tap();
    await expect(list).toContainText('Рейтинг пока пуст');
    await scope('friends').tap();
    await expect(list.locator('.leaderboard-name-btn')).toHaveText(['Bakı Demo', 'Leyla Demo']);
    await expect(list.locator('.leaderboard-card.is-self')).toContainText('1136');
    const row = list.locator('.leaderboard-card.is-self');
    const name = row.locator('.leaderboard-name-btn');
    expect((await name.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await name.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#player-profile-name')).toHaveText('Bakı Demo');
    await page.locator('#player-profile-modal-close').tap();
    // Simulate one lost read only. Real app retry must keep the original mode and filter.
    await page.evaluate(() => {
        const account = window.game.account, original = account.getLeaderboard.bind(account);
        account.getLeaderboard = (...args) => { account.getLeaderboard = original; throw Error('Offline sample'); };
    });
    await scope('overall').tap();
    await expect(list.locator('.leaderboard-retry')).toHaveText('Повторить');
    expect(await page.evaluate(() => window.game.accountOnline)).toBe(true);
    await list.locator('.leaderboard-retry').tap();
    await expect(list.locator('.leaderboard-name-btn')).toHaveText(['Bakı Demo']);
    await expect(mode('classic101')).toHaveAttribute('aria-pressed','true');
    await expect(scope('overall')).toHaveAttribute('aria-pressed','true');
});

test('staged provenance agrees with packaged metadata and survives a fresh page load', async ({page}) => {
    const read = () => page.evaluate(() => ({
        source: window.DOMINO_CLIENT_BUILD.gitCommit, built: window.DOMINO_CLIENT_BUILD.builtAt,
        metaSource: document.querySelector('meta[name="domino-studio-source"]').content,
        metaBuilt: document.querySelector('meta[name="domino-studio-built-at"]').content,
        frozen:Object.isFrozen(window.DOMINO_CLIENT_BUILD), loaded: window.game._appJsLoadedAt,
    }));
    const first=await read();
    expect(first.source).toMatch(/^(?:unknown|[0-9a-f]{40}|[0-9a-f]{64})$/);
    if (process.env.DOMINO_EXPECT_SOURCE_SHA) expect(first.source).toBe(process.env.DOMINO_EXPECT_SOURCE_SHA);
    expect(first.metaSource).toBe(first.source);
    expect(first.metaBuilt).toBe(first.built);
    expect(new Date(first.built).toISOString()).toBe(first.built);
    expect(first.frozen).toBe(true);
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>Boolean(window.game?._appJsLoadedAt));
    const again=await read();
    expect(again.source).toBe(first.source); expect(again.built).toBe(first.built);
    expect(again.loaded).not.toBe(first.loaded);
});
