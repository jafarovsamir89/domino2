import { test, expect } from '@playwright/test';
const base = process.env.DOMINO_STUDIO_DEMO_URL || 'http://127.0.0.1:4173';
test.beforeEach(async ({page}) => {
    await page.context().route('**/*', r => new URL(r.request().url()).origin === new URL(base).origin ? r.continue() : r.abort());
    await page.emulateMedia({reducedMotion:'reduce'});
});
async function open(page, layout, language) {
    await page.addInitScript(lang => {
        sessionStorage.setItem('dominoSplashShown','1'); localStorage.setItem('domino-lang', lang);
    }, language);
    await page.goto(base + '/index.html' + (layout ? '?tableDesign=' + layout : ''));
    await page.getByTestId('guest-play').click();
    await expect(page.locator('#player-hand .tile').first()).toBeVisible();
}
// Generate a legal chain by selecting only model-approved attachments. Fixtures exercise rendering,
// not the rules for reaching each position or a real match, network or Android GPU.
async function fixTable(page, {count=4,team=true,length=7}={}) {
    return page.evaluate(async ({count,team,length}) => {
        const g=window.game;
        const {createFullSet}=await import('/js/model.js');
        g._turnCycleId++; clearTimeout(g._firstTurnTimeout); clearTimeout(g._aiTurnTimeout);
        g.clearTurnTimers(); g.clearRoundStage(); g.clearNextDealAdvanceTimeout();
        g.currentRoomState=null; g.playerCount=count; g.isTeamMode=team;
        g.humanPlayerIndex=0; g.playerNames=['Ayla','Emin','Nərmin','Murad'].slice(0,count);
        g.currentPlayer=team?2:0; g.gameActive=true; g.turnInProgress=false; g.openingRequiredTileId=''; g.teamScores=[60,70]; g.teamRoundWins=[1,0];
        g.scores=[30,25,30,45].slice(0,count); g.roundWins=Array(count).fill(0);
        let seed=0x14f132, b, rem;
        const rnd=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
        for (let attempt=0;attempt<300;attempt++) {
            b=new g.board.constructor(); rem=createFullSet();
            if (length) b.placeFirst(rem.splice(3,1)[0]);
            while(b.nodes.length < length) {
                const options = [];
                rem.forEach((tile,i) => b.openEnds.forEach((end,j) => { if(tile.hasValue(end.value)) options.push([i,j]); }));
                if (!options.length) break;
                const [i,j]=options[Math.floor(rnd()*options.length)];
                b.placeTile(rem[i],j); rem.splice(i,1);
            }
            if (b.nodes.length===length) break;
        }
        g.board=b; g.hands=Array.from({length:count},()=>[]);
        rem.forEach((t,i)=>g.hands[i%count].push(t)); g.boneyard=[];
        g.renderer.messageEl.textContent=''; g.renderState();
        return b.nodes.length;
    },{count,team,length});
}
for (const [width,height,lang] of [[320,712,'az'],[390,867,'ru'],[640,360,'ru'],[867,390,'az']]) {
    test('Club table: seat rail, target and real extent '+width+'×'+height, async ({page}, info)=>{
        await page.setViewportSize({width,height}); await open(page, 'club', lang);
        for(const length of [0,7,23,24,27]) {
            expect(await fixTable(page,{length})).toBe(length);
            await expect(page.locator('.club-goal')).toContainText('365');
            await expect(page.locator('.club-turn')).toContainText('Nərmin');
            await expect(page.locator('#opp-top .club-seat-caption')).toHaveText(lang==='ru'?'Напарник':'Tərəfdaş');
            const geometry=await page.evaluate(()=>{
                const rect=s=>document.querySelector(s).getBoundingClientRect();
                const stage=rect('#board-container'), seats=rect('.club-seats'), rack=rect('.hand-container');
                return {clear:seats.bottom<=stage.top+.5 && stage.bottom<=rack.top+.5,stage:stage.height,clip:document.documentElement.scrollWidth>window.innerWidth};
            });
            expect(geometry.clear).toBe(true); expect(geometry.stage).toBeGreaterThan(85); expect(geometry.clip).toBe(false);
            if(length===7||length===24) await page.screenshot({path:info.outputPath('team-'+length+'.png')});
        }
        await fixTable(page,{team:false,length:7});
        await expect(page.locator('#scores-bar .score-item')).toHaveCount(4);
        await expect(page.locator('.club-seat-caption').filter({hasText:lang==='ru'?'Напарник':'Tərəfdaş'})).toHaveCount(0);
        await expect(page.locator('.club-turn')).toHaveText(lang==='ru'?'Ваш ход':'Sizin gedişiniz');
    });
}
test('Receipt shows awarded points once, round wins are not hand points, review is keyboard operable',async({page},info)=>{
    await page.setViewportSize({width:390,height:867}); await open(page,'club','ru'); await fixTable(page);
    await page.evaluate(()=>{
        const g=window.game;
        g.renderer.renderDealEnd('Ayla',[
            {name:'Ayla / Nərmin',isWinner:true,score:75,leftoverHands:[[]]},
            {name:'Emin / Murad',isWinner:false,score:70,handPoints:16,leftoverHands:[[{a:4,b:6}],[{a:1,b:5}]]}
        ],false,15);
    });
    await expect(page.locator('#round-end-title')).toHaveText('Итог раздачи');
    await expect(page.locator('#round-end-title')).toBeFocused();
    for(let i=0;i<4;i++) {
        await page.keyboard.press(i % 2 ? 'Shift+Tab' : 'Tab');
        await expect(page.locator('#round-end-screen .btn-review-toggle')).toBeFocused();
    }
    await expect(page.locator('.club-result-lead')).toHaveText('Победитель: Ayla');
    await expect(page.locator('#round-end-screen .btn-review-toggle svg')).toBeVisible();
    await expect(page.locator('#scores-bar .score-wins:visible')).toHaveCount(0);
    await expect(page.locator('.club-equation')).toHaveAttribute('aria-label','Было: 60; За раздачу: +15; Стало: 75');
    await expect(page.locator('.club-remainder-hand')).toHaveCount(2);
    await page.screenshot({path:info.outputPath('receipt.png')});
    const review=page.getByRole('button',{name:'Посмотреть стол'}); await review.focus(); await review.press('Enter');
    await expect(page.locator('#round-end-screen')).toHaveClass(/review-mode/);
    await page.locator('#round-end-screen .review-mode-tip').click();
    await page.evaluate(()=>window.game.renderer.renderRoundEnd('Ayla',[{name:'Ayla',isWinner:true,score:75,roundWins:2}],1,1,false));
    await expect(page.locator('.club-equation')).toHaveCount(0);
    await expect(page.locator('.club-ledger')).toHaveText('Выиграно раундов: 2');
});
test('A/B reference is the old table, Studio default presents club and solo never invents a partner',async({page})=>{
    await open(page,'classic','az'); await expect(page.locator('.club-seats')).toHaveCount(0);
    await page.reload(); await expect(page.locator('.club-seats')).toHaveCount(0);
    await page.goto(base+'/index.html'); await expect(page.locator('.club-seats')).toHaveCount(1);
    await page.getByTestId('guest-play').click();
    await fixTable(page,{team:false,count:2});
    await expect(page.locator('#scores-bar .score-item')).toHaveCount(2);
    await expect(page.getByText('Tərəfdaş',{exact:true})).toHaveCount(0);
});
test('Inspection is read-only, keeps every dense tile visible by scrolling, and Escape returns to the same table',async({page},info)=>{
    await page.setViewportSize({width:320,height:712}); await open(page,'club','ru'); await fixTable(page,{length:24});
    await page.getByRole('button',{name:'Стол крупным планом'}).click();
    const dialog=page.getByRole('dialog',{name:'Стол крупным планом'});
    await expect(dialog).toBeVisible(); await expect(dialog.getByRole('img')).toHaveCount(24);
    const size=await dialog.locator('.tile').first().boundingBox();
    expect(Math.min(size.width,size.height)).toBe(34); expect(Math.max(size.width,size.height)).toBe(66);
    await page.screenshot({path:info.outputPath('inspect-24.png')});
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(()=>window.game.board.nodes.length)).toBe(24);
    await expect(page.getByRole('button',{name:'Стол крупным планом'})).toBeFocused();
});

test('Studio APK exposes reference design in Pause without closing the live practice',async({page})=>{
    await page.setViewportSize({width:390,height:867}); await open(page,'','ru');
    await page.locator('#menu-btn').click();
    await page.getByText('Оформление стола',{exact:true}).click();
    await page.getByRole('combobox',{name:'Оформление стола'}).selectOption('classic');
    await expect(page.locator('.club-seats')).toHaveCount(1);
    expect(await page.evaluate(()=>window.game.gameActive)).toBe(true);
    await page.reload(); await expect(page.locator('.club-seats')).toHaveCount(0);
});

test('Club team totals are not profiles; a named seat owns its profile and FFA keeps its individual targets',async({page})=>{
    await page.setViewportSize({width:320,height:712}); await open(page,'club','ru');
    await fixTable(page,{length:7});
    await page.evaluate(()=>{
        const g=window.game, r=g.renderer;
        const players=g.playerNames.map((name,i)=>({playerId:'fixture-seat-'+i,name,index:i,score:i,roundWins:0}));
        r.renderScores([{...players[0],name:'Ayla / Nərmin'}, {...players[1],name:'Emin / Murad'}],0);
        r.renderOpponentHands(g.hands,0,players,2);
        g.openPlayerProfileModal=payload=>{window.__openedClubSeat=payload.playerId;};
    });
    await expect(page.locator('#scores-bar button')).toHaveCount(0);
    const named=page.getByRole('button',{name:'Nərmin',exact:true}); await named.focus(); await named.press('Enter');
    expect(await page.evaluate(()=>window.__openedClubSeat)).toBe('fixture-seat-2');
    await page.evaluate(()=>{
        const g=window.game;g.isTeamMode=false;
        g.renderer.renderScores(g.playerNames.map((name,index)=>({name,index,playerId:'fixture-seat-'+index,score:index,roundWins:0})),2);
    });
    await expect(page.locator('#scores-bar button')).toHaveCount(4);
});

for (const language of ['ru', 'az']) {
    test('Club turn text stays readable at true 2× font in narrow layouts (' + language + ')', async ({page})=>{
        async function metrics() {
            return page.evaluate(()=>{
                const boxes = ['.club-goal', '.club-turn'].map(selector => {
                    const node = document.querySelector(selector);
                    const rect = node.getBoundingClientRect();
                    const range = document.createRange();
                    range.selectNodeContents(node);
                    const text = Array.from(range.getClientRects());
                    return {
                        left:rect.left, right:rect.right, top:rect.top, bottom:rect.bottom,
                        font:parseFloat(getComputedStyle(node).fontSize),
                        contained: text.length>0 && text.every(r=>r.left>=rect.left-.6 && r.right<=rect.right+.6)
                    };
                });
                return {boxes,strip:document.querySelector('.club-meta').getBoundingClientRect().height};
            });
        }

        await page.setViewportSize({width:320,height:712});
        await open(page,'club',language);
        for (const width of [320,390]) {
            await page.setViewportSize({width,height:width===320?712:867});
            await page.locator('.club-goal,.club-turn').evaluateAll(nodes=>{
                nodes.forEach(node=>node.style.removeProperty('font-size'));
            });
            await fixTable(page,{length:7});
            await page.evaluate(()=>document.fonts.ready);
            const base = await metrics();
            expect(Math.abs(base.boxes[0].top-base.boxes[1].top)).toBeLessThan(1);
            await page.locator('.club-goal,.club-turn').evaluateAll(nodes=>{
                const sizes=nodes.map(node=>parseFloat(getComputedStyle(node).fontSize));
                nodes.forEach((node,i)=>node.style.setProperty('font-size',sizes[i]*2+'px','important'));
            });
            const other = await metrics();
            expect(other.boxes[1].top).toBeGreaterThanOrEqual(other.boxes[0].bottom-.5);
            await expect(page.locator('.club-turn')).toContainText('Nərmin');

            await page.evaluate(()=>{
                const g=window.game; g.currentPlayer=g.humanPlayerIndex; g.renderState();
            });
            await expect(page.locator('.club-turn')).toHaveText(language==='ru'?'Ваш ход':'Sizin gedişiniz');
            const own = await metrics();
            expect(own.strip).toBeCloseTo(other.strip,1);
            for (const state of [other,own]) state.boxes.forEach((box,i)=>{
                expect(box.font).toBeCloseTo(base.boxes[i].font*2,2);
                expect(box.contained).toBe(true);
                expect(box.left).toBeGreaterThanOrEqual(0);
                expect(box.right).toBeLessThanOrEqual(width);
            });
        }
    });
}
