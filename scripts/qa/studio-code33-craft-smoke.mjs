// Optional native-emulator QA. Opens previews only; reads the wallet but never buys or equips.
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

const SOURCE='50e9e3aac39cd01955e694dc58bc8820c04b6c43';
const TREE='0c6764e9adede112636687a69687543d3d3989fb';
const CRAFTS=['walnut','satin','terrazzo','micarta'];
const fn=(body,arg)=>'('+body.toString()+')('+JSON.stringify(arg)+')';
class CraftStop extends Error {}
const proof=(value,result)=>{if(!value) throw new CraftStop(result);};

function mark(token) {
    if (window.__studioCraftSmoke) return false;
    const state={token,count:0};
    window.__studioCraftSmoke=state;
    window.addEventListener('domino-android-back',()=>state.count++);
    return true;
}

function requestClick(selector) {
    const visible=el=>!!el?.isConnected && !!el.getClientRects().length && !el.disabled &&
        !el.closest('[hidden],[inert],.is-hidden') && getComputedStyle(el).visibility==='visible';
    const element=document.querySelector(selector);
    if (!visible(element)) return false;
    element.scrollIntoView({block:'nearest',inline:'nearest'});
    // Never wait for the application render in the Runtime.evaluate receipt.
    window.setTimeout(()=>{if(visible(element)) element.click();},0);
    return true;
}

function observe({token,finish}) {
    const visible=el=>!!el?.getClientRects().length && !el.closest('[hidden],[inert],.is-hidden') &&
        getComputedStyle(el).visibility==='visible';
    const q=(sel,parent=document)=>parent.querySelector(sel);
    const app=window.game;
    const shop=app?.tileSkinShop;
    const items=Array.isArray(shop?.tileSkins)?shop.tileSkins:null;
    const balance=app?.cosmeticSpendableBalance?.(shop?.wallet);
    const signature=items && Number.isFinite(balance) ? JSON.stringify([balance,shop.equippedKey,items.filter(s=>s.owned).map(s=>s.key).sort()]) : null;
    const key='tiles_'+finish;
    const item=items?.find(x=>x.key===key);
    const grid=q('#cosmetics-shop-table-skins-grid');
    const card=grid?.querySelector('article[data-skin-key="'+key+'"]');
    const dialog=q('#cosmetic-fitting[open]');
    const display=q('.cosmetic-fitting-stage',dialog || document);
    const art=(element,name)=>visible(element) && getComputedStyle(element).backgroundImage.includes('/'+name);
    const faces=[...(display?.querySelectorAll('.tile')||[])];
    const pipCounts=faces.map(e=>[...e.querySelectorAll('.tile-half')].map(h=>h.querySelectorAll('.pip:not(.hidden)').length));
    const confirm=dialog?.querySelector('#cosmetic-fitting-confirm');
    return {
        known:window.__studioCraftSmoke?.token===token,
        backs:window.__studioCraftSmoke?.count,
        documentTime:performance.timeOrigin,
        signed:app?.authResolved===true && app.accountOnline===true,
        offline:window.Capacitor?.getPlatform?.()==='android' && !app?.network?.isMultiplayer && !app?.network?.room,
        home:visible(q('#start-screen.active')),
        shop:visible(q('#cosmetics-shop-modal.active')),
        tileShelf:grid?.dataset.cosmeticShelf==='tile',
        dialog:visible(dialog),
        cardReady:!!item && Number.isFinite(Number(item.price)) && !!card && visible(card.querySelector('.cosmetic-try')),
        catalogReady:!!grid && ['walnut','satin','terrazzo','micarta'].every(f=>grid.querySelector('article[data-skin-key="tiles_'+f+'"]')),
        wallet:signature,
        insufficient:!!item && !item.owned && Number.isFinite(balance) && Number(item.price)>balance,
        cardPurchaseDisabled:card?.querySelector('.table-skin-action')?.disabled===true,
        confirmationDisabled:confirm?.disabled===true,
        art:display?.dataset.tileSkinPreview===key && faces.length===3 && faces.every(el=>art(el,finish+'-face.svg')) &&
            art(dialog?.querySelector('.craft-fittings .craft-back-sample'),finish+'-back.svg'),
        double:visible(faces[2]) && pipCounts[2]?.length===2 && pipCounts[2][0]===4 && pipCounts[2][1]===4,
    };
}

export async function runCraftSmoke({evaluate,waitFor,focus,shell,emit,source,tree,api,code,documentTime}) {
    const token=randomUUID();
    const read=(finish='')=>evaluate(fn(observe,{token,finish}));
    const valid=row=>row?.known && row.signed && row.offline && row.documentTime===documentTime;
    let stage='craft33-preflight';
    let op='pins';
    async function click(selector) {
        let queued;
        try { queued=await evaluate(fn(requestClick,selector)); } catch {}
        // No repeated clicks if CDP dropped the queue receipt.
        proof(queued!==false,'INCONCLUSIVE_CRAFT_CONTROL');
    }
    async function nativeBack(count,finish) {
        op='before-native-back';
        proof(await waitFor(focus,5000),'INCONCLUSIVE_CRAFT_BACK_FOCUS');
        op='adb-key-back';
        shell('input','keyevent','KEYCODE_BACK');
        await delay(650);
        op='observe-native-callback';
        const row=await waitFor(async()=>{
            const seen=await read(finish);
            return valid(seen) && Number.isInteger(seen.backs) && seen.backs>count ? seen : null;
        },6000);
        proof(row && await waitFor(focus,5000),'INCONCLUSIVE_CRAFT_NATIVE_BACK_NOT_OBSERVED');
        proof(row.backs===count+1,'FAILED_CRAFT_NATIVE_BACK_DUPLICATE');
        return row;
    }
    try {
        proof(source===SOURCE && tree===TREE && api==='36' && code==='33','INCONCLUSIVE_CRAFT_WRONG_PIN');
        op='mark-native-callback';
        proof(await evaluate(fn(mark,token)),'INCONCLUSIVE_CRAFT_TRACKER');
        stage='craft33-shop';
        op='open-shop';
        await click('#start-screen.active #start-cosmetics-shop-btn');
        proof(await waitFor(async()=>{const row=await read();return valid(row)&&row.shop;},8000),'INCONCLUSIVE_CRAFT_SHOP_NOT_OBSERVED');
        op='open-tile-shelf';
        await click('#cosmetics-shop-modal.active [data-cosmetic-category="tile"]');
        const base=await waitFor(async()=>{
            const row=await read();return valid(row)&&row.shop&&row.tileShelf&&row.catalogReady&&row.wallet ? row:null;
        },8000);
        proof(base && base.backs===0,'INCONCLUSIVE_CRAFT_CATALOG_NOT_OBSERVED');
        emit(stage,'PASS',{count:CRAFTS.length});

        let insufficient=0;
        for (const finish of CRAFTS) {
            stage='craft33-preview-'+finish;
            op='before-try-on';
            const card=await read(finish);
            proof(valid(card)&&card.shop&&card.cardReady&&!card.dialog&&card.wallet===base.wallet,'INCONCLUSIVE_CRAFT_PREVIEW_CONTROL');
            op='open-try-on';
            await click('#cosmetics-shop-table-skins-grid [data-skin-key="tiles_'+finish+'"] .cosmetic-try');
            const opened=await waitFor(async()=>{
                const row=await read(finish);return valid(row)&&row.dialog ? row:null;
            },6500);
            proof(opened,'INCONCLUSIVE_CRAFT_PREVIEW_NOT_OBSERVED');
            proof(opened.art&&opened.double,'FAILED_CRAFT_TRY_ON_ART_OR_DOUBLE');
            if(opened.insufficient) {
                proof(opened.cardPurchaseDisabled&&opened.confirmationDisabled,'FAILED_CRAFT_UNAFFORDABLE_ACTIONS_ENABLED');
                insufficient++;
            }
            proof(opened.wallet===base.wallet,'FAILED_CRAFT_PREVIEW_CHANGED_WALLET_OR_OWNERSHIP');
            if(finish!=='micarta') {
                op='close-fitted-preview';
                await click('#cosmetic-fitting[open] .cosmetic-fitting-actions button:first-child');
                proof(await waitFor(async()=>{const row=await read();return valid(row)&&row.shop&&!row.dialog;},6500),
                    'INCONCLUSIVE_CRAFT_PREVIEW_CLOSE');
            }
            emit(stage,'PASS',{frontAndBack:true,double:true,insufficientObserved:opened.insufficient});
        }
        stage='craft33-native-back-preview';
        const shop=await nativeBack(0,'micarta');
        proof(shop.shop&&!shop.dialog,'FAILED_CRAFT_BACK_DID_NOT_CLOSE_PREVIEW_ONLY');
        emit(stage,'PASS',{oneNativeCallback:true});
        stage='craft33-native-back-shop';
        const home=await nativeBack(1,'');
        proof(home.home&&!home.shop&&!home.dialog&&home.wallet===base.wallet,'FAILED_CRAFT_BACK_DID_NOT_RETURN_TO_SAME_HOME');
        emit(stage,'PASS',{oneNativeCallback:true,walletAndOwnershipUnchanged:true,
            unaffordablePreviewsObserved:insufficient,noPurchaseAction:true});
        return true;
    } catch(error) {
        emit(stage,error instanceof CraftStop ? error.message : 'INCONCLUSIVE_CRAFT_PROBE_IO',{op});
        return false;
    }
}
