// QA checkout only. No app-data reset, screenshots, real logins, or providers.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {osFocus, packageId} from './native-back-evidence.mjs';

const {ANDROID_SERIAL:serial, SOURCE_REV:source, SOURCE_TREE:tree, STUDIO_CODE:code,
    STUDIO_NAME:version, STUDIO_APK_SHA256:apkSha, API:api} = process.env;
const origin='https://studio-domino.localhost';
const component=packageId+'/az.simplesoft.dominotelefon.MainActivity';
let stage='preflight';
const emit = (result,details={}) => console.log(JSON.stringify({suite:'studio-final-home',stage,result,...details}));
class GateStop extends Error {}
const requireProof = (proof,result) => { if (!proof) throw new GateStop(result); };
const adb = (...args) => execFileSync('adb',['-s',serial,...args],
    {encoding:'utf8',timeout:10000,maxBuffer:6e6,stdio:['ignore','pipe','pipe']}).trim();
const shell = (...args) => adb('shell',...args);
const focus = () => {
    const state=osFocus(shell('dumpsys','activity','activities'),shell('dumpsys','input'));
    return state.activity===true && state.input===true;
};
async function waitFor(read,ms=18000) {
    const deadline=Date.now()+ms;
    do {
        try { const value=await read(); if(value) return value; } catch {}
        await delay(250);
    } while(Date.now()<deadline);
    return null;
}

// Reopen the exact Studio CDP target after the expected demo login reload.
async function withStudioCdp(operation) {
    const pid=shell('pidof',packageId);
    requireProof(/^\d+$/.test(pid),'INCONCLUSIVE_WEBVIEW_PID');
    const port=adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);
    requireProof(/^\d+$/.test(port),'INCONCLUSIVE_WEBVIEW_FORWARD');
    let ws;
    try {
        const url='http://127.0.0.1:'+port+'/json/list';
        const pages=await (await fetch(url,{signal:AbortSignal.timeout(2500),redirect:'error'})).json();
        const targets=pages.filter(p=>p.type==='page' && new URL(p.url).origin===origin);
        requireProof(targets.length===1,'INCONCLUSIVE_WEBVIEW_TARGET');
        const address=new URL(targets[0].webSocketDebuggerUrl);
        requireProof(address.protocol==='ws:' && ['127.0.0.1','localhost'].includes(address.hostname) &&
            address.port===port && !address.username && !address.password,'INCONCLUSIVE_WEBVIEW_ENDPOINT');
        ws=new WebSocket(address);
        await new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>reject(Error('CDP open timeout')),2400);
            ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
            ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('CDP open failed'));},{once:true});
        });
        let seq=0;
        const send=(method,params)=>new Promise((resolve,reject)=>{
            const id=++seq;
            const finish=(next,value)=>{
                clearTimeout(timer);
                ws.removeEventListener('close',closed);
                ws.removeEventListener('message',onMessage);
                next(value);
            };
            const closed=()=>finish(reject,Error('CDP closed'));
            const onMessage=event=>{
                let msg;
                try { msg=JSON.parse(event.data); }
                catch { finish(reject,Error('Invalid local CDP response'));return; }
                if (msg.id!==id) return;
                if (msg.error || msg.result?.exceptionDetails) finish(reject,Error('CDP command unavailable'));
                else finish(resolve,msg.result);
            };
            const timer=setTimeout(()=>finish(reject,Error('CDP command timeout')),2400);
            ws.addEventListener('close',closed);
            ws.addEventListener('message',onMessage);
            try { ws.send(JSON.stringify({id,method,params})); }
            catch { finish(reject,Error('CDP send unavailable')); }
        });
        return await operation(send);
    } finally {
        try {ws?.close();} catch {}
        try {adb('forward','--remove','tcp:'+port);} catch {}
    }
}

const evaluateOn=async(send,expression)=>(await send('Runtime.evaluate',{expression,returnByValue:true}))?.result?.value;
const evaluate=expression=>withStudioCdp(send=>evaluateOn(send,expression));

// Only the optional pause draft asks for a real WebView touch sequence. Read
// the hit point and send both events through the same exact-origin connection.
const touchAt=expression=>withStudioCdp(async send=>{
    const point=await evaluateOn(send,expression);
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y) || point.x<0 || point.y<0) return false;
    try {
        await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x,y:point.y}]});
        await delay(70);
        await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    } catch(error) {
        try { await send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]}); } catch {}
        throw error;
    }
    return true;
});

function observe(expectation) {
    const visible = selector => {
        const el=document.querySelector(selector);
        return !!el?.getClientRects().length && !el.closest('[hidden],[inert],.is-hidden') &&
            getComputedStyle(el).visibility==='visible';
    };
    const active=selector=>visible(selector) && !document.querySelector(selector).disabled;
    const meta=key=>document.querySelector('meta[name="domino-studio-'+key+'"]')?.content;
    const build=window.DOMINO_CLIENT_BUILD;
    const built=meta('built-at');
    const flags=window.DOMINO_MONETIZATION_FLAGS;
    return {
        native:window.Capacitor?.getPlatform?.()==='android',
        ready:window.game?.authResolved===true && !visible('#splash-screen'),
        offline:meta('build')==='offline-tester',
        sourceMatches:meta('source')===expectation.source && build?.gitCommit===expectation.source,
        versionMatches:meta('version')===expectation.version && meta('code')===expectation.code,
        buildFrozen:!!build && Object.isFrozen(build) && typeof built==='string' && Number.isFinite(Date.parse(built)) && build.builtAt===built,
        billingOff:flags?.billingEnabled===false && flags?.adsEnabled===false,
        documentTime:performance.timeOrigin,
        guestMarker:window.__studioHomeGuestMarker===expectation.marker,
        onlineFixture:window.game?.accountOnline===true,
        home:visible('#start-screen.active'),
        testLogin:active('#studio-tester-login'),
        practice:active('#quick-practice-btn'),
        shortcutsVisible:visible('#start-screen.active .home-shortcuts'),
        signedInControls:['#open-online-group-btn','#account-btn','#open-social-btn','#start-cosmetics-shop-btn',
            '#open-leaderboard-btn','#start-coin-shop-btn'].every(active),
        profile:visible('#account-modal.active'),
        profileSettings:visible('#account-settings-panel'),
        profileVersion:visible('#studio-demo-status h3') &&
            document.querySelector('#studio-demo-status h3').textContent.includes(expectation.version+' ('+expectation.code+')'),
    };
}
const fn=(body,arg)=>'('+body.toString()+')('+JSON.stringify(arg)+')';
function click(sel) {
    const el=document.querySelector(sel);
    if (!el?.getClientRects().length || el.disabled || el.closest('[hidden],[inert],.is-hidden') ||
        getComputedStyle(el).visibility!=='visible') return false;
    el.click();return true;
}

try {
    requireProof(/^emulator-\d+$/.test(serial??'') && /^[0-9a-f]{40}$/.test(source??'') &&
        /^[0-9a-f]{40}$/.test(tree??'') && /^[0-9a-f]{64}$/.test(apkSha??'') &&
        /^[1-9][0-9]{0,7}$/.test(code??'') && Number(code)>=32 &&
        /^\d+\.\d+\.\d+-studio-test$/.test(version??'') && api==='36','FAILED_REQUIRED_PINS');
    requireProof(shell('getprop','ro.kernel.qemu')==='1' && shell('getprop','ro.build.version.sdk')===api,
        'INCONCLUSIVE_TARGET_NOT_EXPECTED_AVD');
    const installed=shell('dumpsys','package',packageId);
    requireProof(/flags=\[[^\]]*\bDEBUGGABLE\b/.test(installed) &&
        !/(?:^|\n)\s*(?:android\.permission\.(?:INTERNET|RECORD_AUDIO|POST_NOTIFICATIONS|MODIFY_AUDIO_SETTINGS)|com\.android\.vending\.BILLING)\b/.test(installed),
    'FAILED_NOT_OFFLINE_DEBUG_STUDIO');
    stage='installed-apk';
    const installedPath=shell('pm','path',packageId);
    requireProof(/^package:\/data\/app\/[a-zA-Z0-9._~+/=-]+\/base\.apk$/.test(installedPath),'INCONCLUSIVE_INSTALLED_PATH');
    const installedHash=shell('/system/bin/sha256sum',installedPath.slice('package:'.length)).split(/\s+/)[0];
    requireProof(installedHash===apkSha,'FAILED_INSTALLED_APK_SHA');
    emit('PASS',{source,tree,apkSha,api});

    stage='guest-home';
    requireProof(/^Status:\s*ok$/m.test(shell('am','start','-W','-n',component)),'INCONCLUSIVE_ACTIVITY_LAUNCH');
    const expectation={source,version,code,marker:randomUUID()};
    const read=()=>evaluate(fn(observe,expectation));
    const guest=await waitFor(async()=>{const row=await read();return row.native && row.ready ? row : null;});
    requireProof(guest && await waitFor(focus,5000),'INCONCLUSIVE_GUEST_OBSERVATION');
    requireProof(guest.offline && guest.sourceMatches && guest.versionMatches && guest.buildFrozen && guest.billingOff,'FAILED_PACKAGED_IDENTITY');
    requireProof(!guest.onlineFixture,'INCONCLUSIVE_AVD_NOT_FRESH');
    requireProof(guest.home && guest.testLogin && guest.practice && !guest.shortcutsVisible,'FAILED_GUEST_HOME_CONTROLS');
    emit('PASS');

    stage='tester-login';
    requireProof(await evaluate(fn(marker=>{window.__studioHomeGuestMarker=marker;return true;},expectation.marker)),
        'INCONCLUSIVE_LOGIN_MARKER');
    // The reload may close CDP before acknowledging the click. Don't click twice;
    // require a new document and actual authenticated state instead of its ACK.
    let accepted;
    try { accepted=await evaluate(fn(click,'#studio-tester-login')); } catch {}
    requireProof(accepted!==false,'FAILED_LOGIN_CONTROL');
    const signed=await waitFor(async()=>{
        const row=await read();
        return row.native && row.ready && row.documentTime!==guest.documentTime &&
            !row.guestMarker && row.onlineFixture ? row : null;
    },25000);
    requireProof(signed && await waitFor(focus,5000),'INCONCLUSIVE_TESTER_LOGIN_RELOAD');
    requireProof(signed.offline && signed.sourceMatches && signed.versionMatches && signed.buildFrozen && signed.billingOff,'FAILED_RELOADED_IDENTITY');
    emit('PASS',{method:'OFFLINE_TESTER'});

    stage='signed-in-home';
    requireProof(signed.home && signed.practice && !signed.testLogin && signed.shortcutsVisible && signed.signedInControls,
        'FAILED_SIGNED_IN_CONTROLS');
    emit('PASS');

    if (process.env.STUDIO_NATIVE_PAUSE_DRAFT==='1') {
        stage='pause-draft';
        const {runPracticePauseDraft}=await import('./studio-practice-pause-draft.mjs');
        const passed=await runPracticePauseDraft({evaluate,touchAt,waitFor,focus,shell,source,tree,api,
            emit:(phase,result,details)=>{stage=phase;emit(result,details);}});
        stage='overall';
        requireProof(passed,'INCONCLUSIVE_PAUSE_DRAFT_NOT_PASSED');
    } else {
        stage='profile-settings';
        requireProof(await evaluate(fn(click,'#account-btn')),'FAILED_PROFILE_ACTION');
        requireProof(await waitFor(async()=> (await read()).profile,6000),'INCONCLUSIVE_PROFILE_OPEN');
        requireProof(await evaluate(fn(click,'#account-modal.active [data-profile-tab="settings"]')),'FAILED_SETTINGS_ACTION');
        const settings=await waitFor(async()=>{
            const row=await read();
            return row.profile && row.profileSettings ? row : null;
        },6000);
        requireProof(settings && await waitFor(focus,5000),'INCONCLUSIVE_PROFILE_SETTINGS');
        requireProof(settings.profileVersion && settings.documentTime===signed.documentTime,'FAILED_PROFILE_VERSION_OR_DOCUMENT');
        emit('PASS');
    }
    stage='overall';emit('PASS',{method:'CDP_DOM_ACTIONS_ON_NATIVE_EMULATOR'});
} catch(error) {
    emit(error instanceof GateStop ? error.message : 'INCONCLUSIVE_PROBE_OPERATION');
    process.exitCode=1;
}
