// Local-only diagnostic for a disposable Android emulator with a debug Studio
// build installed. Independent cold starts; no whole-app data wipe, root, screenshot,
// user accounts, network to providers, private logs or navigation-setting changes.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {assessImeBack, assessMatchBack, assessNativeBack, osFocus, osImeVisibility, packageId as pkg} from './native-back-evidence.mjs';
import {expression, installFixedChoice, matchFixtureOwnership, readComposer, readMatch, trackBack, trackComposer, visibleCenter} from './native-back-scenarios.mjs';

const suite = process.argv[2] || 'profile';
if (process.argv.length>3 || !['profile','match','ime','all'].includes(suite)) {
    throw Error('Usage: node scripts/qa/native-back-probe.mjs [profile|match|ime|all]');
}
const serial = process.env.ANDROID_SERIAL;
if (!/^emulator-\d+$/.test(serial || '')) throw Error('Set ANDROID_SERIAL to a disposable Android emulator ID.');
const component = pkg + '/az.simplesoft.dominotelefon.MainActivity';
const adb = (...args) => {
    try {
        return execFileSync(process.env.ADB || 'adb', ['-s',serial,...args],
            {encoding:'utf8',timeout:8000,maxBuffer:6e6,stdio:['ignore','pipe','pipe']}).trim();
    } catch {
        // Do not log raw diagnostics or emulator command output on errors.
        throw Error('ADB command unavailable: '+args[0]);
    }
};
const shell = (...args) => adb('shell',...args);
if (shell('getprop','ro.kernel.qemu') !== '1') throw Error('This probe refuses non-emulator targets.');
const packageDump = shell('dumpsys','package',pkg);
if (!/flags=\[[^\]]*\bDEBUGGABLE\b/.test(packageDump) || /(?:^|\n)\s*android\.permission\.INTERNET\b/.test(packageDump)) {
    throw Error('Requires an installed debuggable offline Studio package.');
}
const focus = () => osFocus(shell('dumpsys','activity','activities'),shell('dumpsys','input'));
const imeVisible = () => osImeVisibility(shell('dumpsys','window','displays'));
const ready = async (fn, timeout=12000) => {
    const until = Date.now() + timeout;
    do { try { const val = await fn(); if(val) return val; } catch {} await delay(200); } while (Date.now() < until);
    return null;
};
class ProbePhaseError extends Error {
    constructor(phase) { super('Studio QA phase unavailable'); this.phase=phase; }
}
async function at(phase,operation) {
    try { return await operation(); }
    catch(error) { if (error instanceof ProbePhaseError) throw error; throw new ProbePhaseError(phase); }
}
const phaseOf = (error,fallback) => error instanceof ProbePhaseError ? error.phase : fallback;
async function target() {
    const pid = shell('pidof',pkg).split(' ')[0];
    if (!/^\d+$/.test(pid)) throw Error('No target PID');
    const port = adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid);
    if (!/^\d+$/.test(port)) throw Error('No forwarded port');
    let ws;
    const close = () => { try {ws?.close();} catch {} try {adb('forward','--remove','tcp:'+port);} catch {} };
    try {
        const pages = await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2500)})).json();
        const page=pages.find(p => new URL(p.url).origin === 'https://studio-domino.localhost' && p.type === 'page');
        if (!page) throw Error('No Studio web target');
        const address = new URL(page.webSocketDebuggerUrl);
        if (!['localhost','127.0.0.1'].includes(address.hostname) || address.port !== port || address.protocol !== 'ws:') throw Error('Unexpected CDP endpoint');
        ws = new WebSocket(address);
        await new Promise((resolve,reject) => {
            const timer = setTimeout(()=>reject(Error('Socket connect timeout')),2200);
            ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
            ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('CDP open failed'));},{once:true});
        });
        let seq=0;
        async function send(method,params) {
            const id=++seq;
            return new Promise((resolve,reject)=>{
                const done=(fn,value)=>{ clearTimeout(timer); ws.removeEventListener('message',reply); ws.removeEventListener('close',lost); fn(value); };
                const lost=()=>done(reject,Error('WebView disconnected'));
                const reply=e=>{const msg=JSON.parse(e.data);if(msg.id!==id)return;
                    if(msg.error || msg.result?.exceptionDetails) done(reject,Error('WebView evaluation unavailable'));
                    else done(resolve,msg.result?.result?.value);
                };
                const timer=setTimeout(()=>done(reject,Error('WebView did not reply')),2000);
                ws.addEventListener('message',reply);ws.addEventListener('close',lost);
                ws.send(JSON.stringify({id,method,params}));
            });
        }
        const evaluate = expression => send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
        return {evaluate,send,close};
    } catch(e) {close();throw e;}
}
// Reacquire adb forwarding/CDP after each cold start and after the actual OS
// gesture. A missing/replaced document never qualifies as success.
async function evaluate(expression) {
    const session=await target();
    try{return await session.evaluate(expression);} finally{session.close();}
}
const seen = sel => `Boolean(document.querySelector(${JSON.stringify(sel)})?.getClientRects().length && !document.querySelector(${JSON.stringify(sel)})?.closest('[hidden], [inert], .is-hidden'))`;
const profile = seen('#account-modal.active'), home = seen('#start-screen.active');
const q = sel => `document.querySelector(${JSON.stringify(sel)})`;
const click = sel => evaluate(`(() => {const el=${q(sel)};if(!el || el.disabled || !${seen(sel)}) return false; el.click();return true;})()`);
const gestureMode = () => shell('cmd','overlay','list','--user','0').split('\n')
    .some(line=>line.trim()==='[x] com.android.internal.systemui.navbar.gestural');
async function startAtHome() {
    // At most one clean setup retry, always before a Back could have been injected.
    for (let attempt=0;attempt<2;attempt++) {
        await at('activity-force-stop',()=>shell('am','force-stop',pkg));
        await delay(350);
        const status=await at('activity-launch',()=>shell('am','start','-W','-n',component));
        if (!/^Status:\s*ok$/m.test(status)) continue;
        if (!await ready(()=>evaluate('window.Capacitor?.getPlatform?.()==="android" && !!window.game?.authResolved && '+home),18000)) continue;
        if (await ready(()=>{const active=focus();return active.activity===true && active.input===true;},5000)) return true;
    }
    return false;
}

async function injectBack(kind,onAttempt) {
    if(kind==='key') { onAttempt(); shell('input','keyevent','KEYCODE_BACK'); return null; }
    // wm size is the unrotated coordinate space. screen size, not the
    // keyboard-shrunk layout/visual viewport, identifies portrait orientation.
    if(!await at('edge-orientation',()=>evaluate('screen.width < screen.height'))) return 'INCONCLUSIVE_ORIENTATION';
    const display=await at('edge-display',()=>shell('wm','size'));
    const dims=[...display.matchAll(/(?:Physical|Override) size: (\d+)x(\d+)/g)].at(-1);
    if(!dims) return 'INCONCLUSIVE_DISPLAY';
    const w=Number(dims[1]), h=Number(dims[2]), x=kind==='left'?2:w-3, y=Math.round(h*.42);
    onAttempt();
    shell('input','touchscreen','swipe',String(x),String(y),String(kind==='left'?Math.round(w*.4):Math.round(w*.6)),String(y),'330');
    return null;
}

async function probeStep(kind,{stage,read,assess,checkIme,initialCallbacks=0}) {
    const header = stage ? {kind,stage} : {kind};
    let input='not-attempted';
    try {
        const before=await at('before-focus',focus);
        if (before.activity!==true || before.input!==true) return {...header,before,input,result:'INCONCLUSIVE_SETUP_FOCUS'};
        const beforeIme=checkIme ? await at('before-ime-insets',imeVisible) : undefined;
        if (checkIme && beforeIme!==(stage==='dismiss-ime')) return {...header,before,beforeIme,input,result:'INCONCLUSIVE_IME_SETUP'};
        const unavailable=await at('back-input',()=>injectBack(kind,()=>{input='attempted';}));
        if (unavailable) return {...header,before,beforeIme,input,result:unavailable};
        input='adb-returned'; // Not evidence of delivery; the classifiers still require OS/WebView observations.
        await delay(650);
        if(checkIme && await at('after-ime-insets',imeVisible)!==false) {
            await ready(()=>imeVisible()===false,4000);
        }
        let after=await at('after-focus',focus);
        if (after.activity!==true || after.input!==true) {await delay(700);after=await at('after-focus',focus);}
        const afterIme=checkIme ? await at('after-ime-insets',imeVisible) : undefined;
        const obs=await ready(read,4500) || {};
        const callbacks = Number.isInteger(obs.callbacks) ? obs.callbacks - initialCallbacks : null;
        const evidence={...header,before,after,beforeIme,afterIme,...obs,callbacks,input};
        return {...evidence,result:assess(evidence)};
    } catch(error) {
        return {...header,input,phase:phaseOf(error,'evidence-assessment'),result:'INCONCLUSIVE_PROBE_PHASE'};
    }
}

async function profileFlow(kind,token,report) {
    if(!await ready(()=>click('#account-btn')) || !await ready(()=>evaluate(profile))) {
        report({kind,result:'INCONCLUSIVE_PROFILE_SETUP',os:focus()}); return;
    }
    const read = () => evaluate(`({documentSame:window.__studioQA?.token===${JSON.stringify(token)},callbacks:window.__studioQA?.count,rootVisible:${home},profileVisible:${profile}})`);
    report(await probeStep(kind,{read,assess:assessNativeBack}));
}

async function matchFlow(kind,token,report) {
    const tile = '#player-hand .tile.playable[data-hand-index="0"]';
    const read = () => evaluate(expression(readMatch,token));
    const init = 'window.game?.gameActive === true && document.querySelectorAll("#player-hand .tile").length === 7';
    const setupFailure = (phase,setup) => report({kind,stage:'cancel-choice',input:'not-attempted',phase,setup,result:'INCONCLUSIVE_MATCH_SETUP'});
    const prepared=await at('match-resume-precheck',()=>evaluate(expression(matchFixtureOwnership,'prepare')));
    if (!['PRACTICE_READY','OWNED_PRACTICE_RESET'].includes(prepared)) return setupFailure('match-resume-precheck',prepared);
    if (!await ready(()=>click('[data-testid="guest-play"]'))) return setupFailure('practice-button');
    if (!await ready(()=>evaluate(init))) return setupFailure('practice-start');
    const owned=await at('match-resume-mark',()=>evaluate(expression(matchFixtureOwnership,'mark')));
    if (owned!=='OWNED_PRACTICE_MARKED') return setupFailure('match-resume-mark',owned);
    if (!await at('match-position',()=>evaluate(expression(installFixedChoice)))) return setupFailure('match-position');
    if (!await ready(()=>click(tile))) return setupFailure('match-playable-tile');
    if (!await ready(async()=>{const row=await read();return row.matchActive && row.matchSame && row.choiceVisible && row.choiceCount===2 && row.selected && !row.menuVisible && row.callbacks===0;}))
        return setupFailure('match-two-end-choice');
    let initialCallbacks=0;
    for (const stage of ['cancel-choice','open-menu','resume-match']) {
        const row=await probeStep(kind,{stage,read,assess:assessMatchBack,initialCallbacks});
        report(row);
        if (row.result!=='PASS') return; // No inference about later, unrun actions.
        initialCallbacks+=row.callbacks;
    }
}

async function tapComposer() {
    const selector='#account-message-input';
    const session=await target();
    try {
        const point=await session.evaluate(expression(visibleCenter,selector));
        if(!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
        // CDP touch is setup only (focus the field). Android owns the actual
        // keyboard shown/hidden state; Back and the synthetic draft use ADB.
        await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
        await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        return true;
    } finally {session.close();}
}

async function imeFlow(kind,token,report) {
    const stage='dismiss-ime';
    const composer='#account-message-input';
    const read=()=>evaluate(expression(readComposer,token));
    const draft='StudioNativeDraft';
    const accountReady='window.game?.accountOnline === true';
    const accountState=await ready(async()=>({online:await evaluate(accountReady)}),5000);
    if (!accountState) {report({kind,stage,input:'not-attempted',phase:'studio-auth-state',result:'INCONCLUSIVE_STUDIO_AUTH'});return;}
    if (!accountState.online) {
        if (!await ready(()=>click('#studio-tester-login')) || !await ready(()=>evaluate(accountReady))) {
            report({kind,stage,input:'not-attempted',phase:'studio-auth-entry',result:'INCONCLUSIVE_STUDIO_AUTH'});return;
        }
    }
    // Studio's offline tester login intentionally reloads the page. Only set
    // the document marker after that expected setup reload, never after Back.
    if (!await ready(()=>evaluate(expression(trackBack,token)),5000)) {
        report({kind,stage,input:'not-attempted',phase:'ime-webview-tracker',result:'INCONCLUSIVE_BACK_TRACKER'});return;
    }
    if (!await ready(()=>click('#open-social-btn')) ||
        !await ready(()=>click('#social-friends-panel .friend-card .message-action-btn')) ||
        !await ready(()=>evaluate(seen(composer)+' && !'+q(composer)+'?.disabled')) ||
        !await at('ime-draft-tracker',()=>evaluate(expression(trackComposer,draft)))) {
        report({kind,stage,input:'not-attempted',phase:'ime-conversation-setup',result:'INCONCLUSIVE_CHAT_SETUP'});return;
    }
    if (!await at('ime-composer-touch',tapComposer) || !await ready(async()=> (await read()).inputFocused && imeVisible()===true,8000)) {
        report({kind,stage,input:'not-attempted',phase:'ime-keyboard-visibility',result:'INCONCLUSIVE_IME_NOT_SHOWN',ime:await at('ime-keyboard-visibility',imeVisible)});return;
    }
    await at('ime-draft-input',()=>shell('input','text',draft));
    if (!await ready(async()=>{const row=await read();return row.chatVisible && row.sameConversation && row.draftSame && row.inputFocused && row.callbacks===0 && row.sendAttempts===0;})) {
        report({kind,stage,input:'not-attempted',phase:'ime-draft-observation',result:'INCONCLUSIVE_DRAFT_SETUP'});return;
    }
    const row=await probeStep(kind,{stage,read,assess:assessImeBack,checkIme:true});
    report(row);
    if(row.result==='PASS') report(await probeStep(kind,{stage:'close-chat',read,assess:assessImeBack,checkIme:true}));
}

const flows = {profile:profileFlow,match:matchFlow,ime:imeFlow};
console.log(JSON.stringify({suite:'native-studio-back',scope:suite,api:shell('getprop','ro.build.version.sdk'),source:'adb Back injection on emulator, not a physical gesture'}));
let success=true;
for (const flow of suite==='all' ? Object.keys(flows) : [suite]) {
    for (const kind of ['key','left','right']) {
        const report = row => {
            console.log(JSON.stringify(flow==='profile' ? row : {case:flow,...row}));
            if(row.result!=='PASS') success=false;
        };
        try {
            if (kind!=='key' && !await at('gesture-mode',gestureMode)) report({kind,input:'not-attempted',result:'INCONCLUSIVE_GESTURE_MODE'});
            else if (!await at('cold-start',startAtHome)) report({kind,input:'not-attempted',result:'INCONCLUSIVE_HOME_STARTUP',os:await at('startup-focus',focus)});
            else {
                const token=randomUUID();
                if (flow!=='ime' && !await ready(()=>evaluate(expression(trackBack,token)),5000)) report({kind,input:'not-attempted',result:'INCONCLUSIVE_BACK_TRACKER'});
                else await flows[flow](kind,token,report);
            }
        } catch(e) {
            report({kind,input:'not-attempted',phase:phaseOf(e,'flow-setup'),result:'INCONCLUSIVE_PROBE_PHASE'});
        }
    }
}
process.exitCode=success?0:1;
