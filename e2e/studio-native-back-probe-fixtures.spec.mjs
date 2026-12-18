import {expect,test} from '@playwright/test';
import {expression,installFixedChoice,matchFixtureOwnership,readComposer,readMatch,trackBack,trackComposer,visibleCenter} from '../scripts/qa/native-back-scenarios.mjs';

// Validate the exact probe's setup/observations in the staged DOM, not Android
// delivery. No simulated Back or IME event is used in these fixture checks.
test.use({hasTouch:true,isMobile:true,viewport:{width:390,height:844}});
test.beforeEach(async ({page})=>{
    test.skip(process.env.DOMINO_STUDIO_DEMO_QA!=='1','Use the staged, offline Studio test server');
    const url=new URL(process.env.DOMINO_STUDIO_DEMO_URL);
    if(url.protocol!=='http:' || !['127.0.0.1','[::1]','localhost'].includes(url.hostname)) throw Error('Loopback Studio only');
    await page.route('**/*',route=>new URL(route.request().url()).origin===url.origin ? route.continue() : route.abort());
    await page.addInitScript(()=>sessionStorage.setItem('dominoSplashShown','1'));
    await page.goto(url.origin);
    await page.waitForFunction(()=>window.game?.authResolved);
});

test('native match probe can reach a real practice match and prepare a two-end choice',async({page})=>{
    expect(await page.evaluate(expression(trackBack,'fixture'))).toBe(true);
    await page.getByTestId('guest-play').evaluate(el=>el.click());
    await expect(page.locator('#player-hand .tile')).toHaveCount(7);
    expect(await page.evaluate(expression(installFixedChoice))).toBe(true);
    await page.locator('#player-hand .tile.playable[data-hand-index="0"]').evaluate(el=>el.click());
    await expect.poll(()=>page.evaluate(expression(readMatch,'fixture'))).toEqual({documentSame:true,callbacks:0,
        matchSame:true,matchActive:true,choiceVisible:true,choiceCount:2,selected:true,menuVisible:false});
    expect(await page.evaluate(expression(readMatch,'wrong-document'))).toEqual({documentSame:false});
});

test('cold-started native scenarios reset only their own saved offline practice',async({page})=>{
    const own = action => page.evaluate(expression(matchFixtureOwnership,action));
    const practice = page.getByTestId('guest-play');
    const board = page.locator('#game-screen.active');
    const coldStart = async() => { await page.reload();await page.waitForFunction(()=>window.game?.authResolved); };
    const startPractice = async() => { await practice.evaluate(el=>el.click());await expect(board.locator('#player-hand .tile')).toHaveCount(7); };
    expect(await own('prepare')).toBe('PRACTICE_READY');
    await startPractice();
    expect(await own('mark')).toBe('OWNED_PRACTICE_MARKED');
    await page.evaluate(()=>{
        window.game.persistGameResumeSnapshot();
        localStorage.setItem('domino.qa.unrelated-preference','untouched');
    });
    await coldStart();
    // Reproduce the previous positive key case leaving the next one stuck at home.
    await practice.evaluate(el=>el.click());
    await expect(page.locator('#resume-session-banner')).toBeVisible();
    await expect(board).toHaveCount(0);
    expect(await own('prepare')).toBe('OWNED_PRACTICE_RESET');
    await expect(page.locator('#resume-session-banner')).toBeHidden();
    expect(await page.evaluate(()=>localStorage.getItem('domino.qa.unrelated-preference'))).toBe('untouched');
    await startPractice();
    await page.evaluate(()=>window.game.persistGameResumeSnapshot());
    await coldStart();
    // This second session was never marked: its snapshot is not ours to clear.
    expect(await own('prepare')).toBe('UNKNOWN_RESUME_PROTECTED');
    await expect(page.locator('#resume-session-banner')).toBeVisible();
    expect(await page.evaluate(()=>Boolean(window.game.account.getStoredGameResumeState()?.sessionId))).toBe(true);
});

test('native IME probe finds the actual Studio composer without overwriting an existing draft',async({page})=>{
    await page.locator('#studio-tester-login').evaluate(el=>el.click());
    await page.waitForFunction(()=>window.game?.accountOnline);
    expect(await page.evaluate(expression(trackBack,'fixture'))).toBe(true);
    await page.locator('#open-social-btn').evaluate(el=>el.click());
    await page.locator('#social-friends-panel .friend-card .message-action-btn').first().evaluate(el=>el.click());
    const selector='#account-message-input';
    const input=page.locator(selector), draft='StudioNativeDraft';
    await expect(input).toBeVisible();
    await input.fill('Not to be overwritten');
    expect(await page.evaluate(expression(trackComposer,draft))).toBe(false);
    await expect(input).toHaveValue('Not to be overwritten');
    await input.clear();
    await input.evaluate(el=>el.blur());
    await expect(input).not.toBeFocused();
    expect(await page.evaluate(expression(trackComposer,draft))).toBe(true);
    const point=await page.evaluate(expression(visibleCenter,selector));
    expect(point).not.toBeNull();
    const cdp=await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await expect(input).toBeFocused();
    await page.keyboard.type(draft);
    expect(await page.evaluate(expression(readComposer,'fixture'))).toMatchObject({documentSame:true,callbacks:0,
        sendAttempts:0,chatVisible:true,sameConversation:true,inputFocused:true,draftSame:true});
    // A real control action confirms the post-navigation selector in the same bundle.
    await page.locator('#account-messages-back-btn').evaluate(el=>el.click());
    await expect.poll(()=>page.evaluate(expression(readComposer,'fixture'))).toMatchObject({documentSame:true,callbacks:0,
        sendAttempts:0,chatVisible:false,friendsVisible:true});
});
