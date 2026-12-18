import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 568 } });

test.beforeEach(async ({ page }) => {
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA !== '1', 'Android-sized QA requires a loopback Studio bundle');
    const origin = new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) {
        throw new Error('Studio QA is loopback only');
    }
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.origin === origin.origin && !url.pathname.startsWith('/__studio/api/')
            ? route.continue() : route.abort();
    });
    await page.addInitScript(() => sessionStorage.setItem('dominoSplashShown', '1'));
    await page.goto(origin.href);
    await page.locator('#studio-tester-login').tap();
    await page.waitForFunction(() => window.game?.authResolved && window.game?.accountOnline);
    await page.locator('#open-social-btn').tap();
    const friends = page.locator('#social-friends-panel');
    const search = friends.locator('#friends-search-input');
    await search.fill('Leyla');
    await expect(friends.locator('#friends-search-results')).toContainText('Leyla Demo');
    await search.clear();
    await friends.locator('.friend-card').filter({ hasText: 'Leyla' }).first().locator('.message-action-btn').tap();
    await expect(page.locator('#account-messages-conversation-title')).toContainText('Leyla Demo');
    await expect(page.locator('#account-message-input')).toBeEnabled();
});

test('committing a composed Android keyboard word does not send the chat draft', async ({ page }) => {
    const input = page.locator('#account-message-input');
    const sends = await page.evaluateHandle(() => {
        const calls = [];
        window.game.sendDirectMessageWithFallback = async (id, text, tempId) => {
            calls.push({ id, text });
            return { item: { id: tempId, text, senderPlayerId: window.game.getCurrentAccountPlayerId(),
                receiverPlayerId: id, createdAt: new Date().toISOString() } };
        };
        return calls;
    });
    await input.tap();
    await input.fill('Черновик');
    const commit = async extra => input.evaluate((el, options) => {
        const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...options });
        el.dispatchEvent(e);
        return e.defaultPrevented;
    }, extra);

    expect(await commit({ isComposing: true })).toBe(false);
    expect(await commit({ keyCode: 229 })).toBe(false);
    await expect(input).toHaveValue('Черновик');
    expect(await sends.jsonValue()).toEqual([]);
    expect(await commit({})).toBe(true);
    await expect.poll(async () => (await sends.jsonValue()).map(row => row.text)).toEqual(['Черновик']);
    await expect(input).toHaveValue('');
});

test('emoji uses the selection, respects the message limit, and does not leak between screens', async ({ page }) => {
    const input = page.locator('#account-message-input');
    const picker = page.locator('.chat-emoji-picker');
    const emojiButton = page.locator('.composer-emoji-btn');
    const choice = picker.getByRole('button', { name: '😊', exact: true });
    await input.fill('До XX после');
    await input.evaluate(el => el.setSelectionRange(3, 5));
    await emojiButton.tap();
    await choice.tap();
    await expect(input).toHaveValue('До 😊 после');
    await expect(input).toBeFocused();
    expect(await input.evaluate(el => el.selectionStart)).toBe(5);

    const full = 'ж'.repeat(499);
    await input.fill(full);
    await input.evaluate(el => el.setSelectionRange(el.value.length, el.value.length));
    await emojiButton.tap();
    await choice.tap();
    await expect(input).toHaveValue(full);

    await input.evaluate(el => el.setSelectionRange(0, 1));
    await emojiButton.tap();
    await choice.tap();
    await expect(input).toHaveValue('😊' + 'ж'.repeat(498));

    await emojiButton.tap();
    await expect(picker).toBeVisible();
    await page.evaluate(() => document.getElementById('account-messages-back-btn').click());
    await expect(page.locator('#social-friends-panel')).toBeVisible();
    await page.locator('#social-friends-panel .friend-card').filter({ hasText: 'Leyla' }).first().locator('.message-action-btn').tap();
    await expect(input).toHaveValue('');
    await expect(picker).toBeHidden();
});
