import {expect,test} from '@playwright/test';

test.skip(process.env.DOMINO_STUDIO_DEMO_QA!=='1','requires a prepared isolated Studio bundle');
const origin=process.env.DOMINO_STUDIO_DEMO_URL;
const rooms=[
    {roomId:'fixture-a',roomCode:'TEAM44',hostName:'Nərmin',roomMode:'team',gameMode:'telefon',humanSeats:4,connectedPlayers:2,stakeKey:'stake_200'},
    {roomId:'fixture-b',roomCode:'FREE22',hostName:'Murad',roomMode:'ffa',gameMode:'classic101',humanSeats:4,connectedPlayers:1,stakeKey:'stake_500'},
];

async function openLobby(page, viewport, language, first=rooms) {
    expect(new URL(origin).hostname).toBe('127.0.0.1');
    await page.setViewportSize(viewport);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.route('**/*', r=>new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    await page.addInitScript(lang=>{
        sessionStorage.setItem('dominoSplashShown','1'); localStorage.setItem('domino-lang',lang);
    },language);
    await page.goto(origin+'/index.html');
    await page.locator('#studio-tester-login').click();
    await page.waitForFunction(()=>window.game?.authResolved&&window.game?.accountOnline);
    await page.evaluate(initial=>{
        const g=window.game;
        window.roomsVisit={rooms:initial,fail:false,callbacks:[]};
        g.account.getOpenRooms=async()=>{
            const f=window.roomsVisit;
            if (f.wait) await new Promise(resolve=>f.callbacks.push(resolve));
            if(f.fail) throw new Error('fixture error');
            return structuredClone(f.rooms);
        };
    },first);
    await page.locator('#open-online-group-btn').click();
    await page.locator('#open-rooms-btn').click();
}

test('Public lobby separates no matches from empty, resets search, retains focus, and Create retains public visibility',async({page},info)=>{
    await openLobby(page,{width:320,height:712},'ru');
    const modal=page.locator('#open-rooms-modal');
    const search=modal.getByRole('searchbox',{name:'Поиск по коду комнаты или имени игрока'});
    const featured=modal.getByRole('button',{name:'Подключиться: Nərmin · TEAM44'});
    await expect(featured).toBeVisible();
    await expect(modal.getByRole('heading',{name:'Открытые комнаты'})).toBeFocused();
    const chip=modal.locator('[data-room-mode="ffa"]');
    await chip.focus(); await chip.press('Space'); await expect(chip).toBeFocused();
    await expect(chip).toHaveAttribute('aria-pressed','false');
    await expect(modal.locator('.open-room-card')).toHaveCount(1);
    await search.fill('нет такого кода');await search.press('Enter');
    await expect(modal.getByRole('heading',{name:'Подходящих столов нет'})).toBeVisible();
    await page.screenshot({path:info.outputPath('lobby-no-matches-320.png')});
    await modal.getByRole('button',{name:'Сбросить фильтры'}).click();
    await expect(modal.getByRole('heading',{name:'Открытые комнаты'})).toBeFocused();
    await expect(search).toHaveValue(''); await expect(modal.locator('.open-room-card')).toHaveCount(2);
    const create=modal.getByRole('button',{name:'Создать стол',exact:true});
    const textFits=await modal.locator('.open-room-owner').evaluateAll(rows=>rows.every(x=>x.clientWidth>=x.scrollWidth));
    expect(textFits).toBe(true);
    const rect=await create.boundingBox(); expect(rect.height).toBeGreaterThanOrEqual(44);
    expect(rect.x+rect.width).toBeLessThanOrEqual(320);
    await page.screenshot({path:info.outputPath('lobby-with-rooms-320.png')});
    await create.click();
    await expect(modal).not.toHaveClass(/\bactive\b/);
    expect(await page.evaluate(()=>window.game.onlineRoomVisibility)).toBe('open');
    const creation=page.locator('#online-modal');
    await expect(creation.locator('#online-modal-description')).toContainText('Стол появится в общем списке');
    await expect(creation.locator('#online-modal-heading')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    for(let i=0;i<15;i++) {
        expect(await creation.evaluate(el=>el.contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Tab');
    }
});

test('Refresh keeps keyboard focus, flags known stale data, and closed lobby ignores late responses',async({page})=>{
    await openLobby(page,{width:390,height:867},'ru');
    const modal=page.locator('#open-rooms-modal');
    const join=modal.getByRole('button',{name:'Подключиться: Nərmin · TEAM44'});
    await join.focus(); await expect(join).toBeFocused();
    await page.evaluate(()=>{window.roomsVisit.wait=true; void window.game.loadOpenRooms();});
    await page.waitForFunction(()=>window.roomsVisit.callbacks.length === 1);
    await expect(join).toBeFocused();
    await page.evaluate(()=>{window.roomsVisit.rooms[0].connectedPlayers=3;window.roomsVisit.callbacks.shift()();window.roomsVisit.wait=false;});
    await expect(join.locator('..')).toContainText('3/4');
    await expect(join).toBeFocused();
    await page.evaluate(async()=>{window.roomsVisit.fail=true;await window.game.loadOpenRooms();});
    await expect(modal.getByRole('heading',{name:'Не удалось обновить список.'})).toBeVisible();
    await expect(join).toBeFocused();
    await page.evaluate(()=>{window.roomsVisit.fail=false; window.roomsVisit.wait=true; void window.game.loadOpenRooms();});
    await page.waitForFunction(()=>window.roomsVisit.callbacks.length === 1);
    await modal.locator('#open-rooms-modal-close').click();
    await page.evaluate(()=>{window.roomsVisit.callbacks.shift()();window.roomsVisit.wait=false;});
    await expect(modal).not.toHaveClass(/\bactive\b/);
    await expect(page.locator('#open-online-group-btn')).toBeFocused();
});

test('AZ: no open tables and a service error are distinct; Retry restores a real zero result',async({page},info)=>{
    await openLobby(page,{width:390,height:867},'az',[]);
    const modal=page.locator('#open-rooms-modal');
    await expect(modal.getByRole('heading',{name:'Açıq otaq yoxdur'})).toBeVisible();
    await expect(modal.getByRole('button',{name:'Filtrləri sıfırla'})).toHaveCount(0);
    await modal.locator('#open-rooms-modal-close').click();
    await page.evaluate(()=>{window.roomsVisit.fail=true;});
    await page.locator('#open-online-group-btn').click();
    await page.locator('#open-rooms-btn').click();
    await expect(modal.getByRole('heading',{name:'Masalar yüklənmədi'})).toBeVisible();
    await expect(modal.getByRole('heading',{name:'Açıq otaq yoxdur'})).toHaveCount(0);
    await page.screenshot({path:info.outputPath('lobby-network-error-az.png')});
    await page.evaluate(()=>{window.roomsVisit.fail=false;});
    await modal.getByRole('button',{name:'Yenidən yoxla'}).click();
    await expect(modal.getByRole('heading',{name:'Açıq otaq yoxdur'})).toBeVisible();
});

for(const language of ['ru','az']) test('A 320px public lobby keeps title and seat names clear with actual 2× text ('+language+')',async({page},info)=>{
    await openLobby(page,{width:320,height:712},language);
    const first=page.locator('.open-room-card').first(); await expect(first).toBeVisible();
    const labels=page.locator('#open-rooms-heading, #open-rooms-create-btn, .open-room-owner, .open-room-join-btn');
    await labels.evaluateAll(nodes=>{
        const sizes=nodes.map(node=>parseFloat(getComputedStyle(node).fontSize));
        nodes.forEach((node,index)=>node.style.setProperty('font-size',sizes[index]*2+'px','important'));
    });
    const title=await page.locator('#open-rooms-heading').boundingBox();
    const button=await page.locator('#open-rooms-create-btn').boundingBox();
    expect(title.x+title.width<=button.x+.5 || title.y+title.height<=button.y+.5).toBe(true);
    expect(button.x+button.width).toBeLessThanOrEqual(320);
    const owner=first.locator('.open-room-owner');
    expect(await owner.evaluate(node=>node.clientWidth>=node.scrollWidth && parseFloat(getComputedStyle(node).fontSize)>=24)).toBe(true);
    await page.screenshot({path:info.outputPath('public-lobby-'+language+'-200-percent.png')});
});
