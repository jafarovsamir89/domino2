// Local-only diagnostic for a disposable Android emulator with a debug Studio
// build installed. Independent cold starts; no app-data clearing, root, screenshot,
// user accounts, network to providers, private logs or navigation-setting changes.
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {assessNativeBack, osFocus, packageId as pkg} from './native-back-evidence.mjs';

const serial = process.env.ANDROID_SERIAL;
if (!/^emulator-\d+$/.test(serial || '')) throw Error('Set ANDROID_SERIAL to a disposable Android emulator ID.');
const component = pkg + '/az.simplesoft.dominotelefon.MainActivity';
const adb = (...args) => execFileSync(process.env.ADB || 'adb', ['-s',serial,...args], {encoding:'utf8',timeout:8000,maxBuffer:6e6}).trim();
const shell = (...args) => adb('shell',...args);
if (shell('getprop','ro.kernel.qemu') !== '1') throw Error('This probe refuses non-emulator targets.');
if (!/flags=\[[^\]]*\bDEBUGGABLE\b/.test(shell('dumpsys','package',pkg))) throw Error('Requires an installed debuggable Studio package.');
const focus = () => osFocus(shell('dumpsys','activity','activities'),shell('dumpsys','input'));
const ready = async (fn, timeout=12000) => {
    const until = Date.now() + timeout;
    do { try { const val = await fn(); if(val) return val; } catch {} await delay(200); } while (Date.now() < until);
    return null;
};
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
        async function evaluate(expression) {
            const id=++seq;
            return new Promise((resolve,reject)=>{
                const done=(fn,value)=>{ clearTimeout(timer); ws.removeEventListener('message',reply); ws.removeEventListener('close',lost); fn(value); };
                const lost=()=>done(reject,Error('WebView disconnected'));
                const reply=e=>{const msg=JSON.parse(e.data);if(msg.id!==id)return;
                    if(msg.error || msg.result?.exceptionDetails) done(reject,Error('WebView evaluation unavailable'));
                    else done(resolve,msg.result.result.value);
                };
                const timer=setTimeout(()=>done(reject,Error('WebView did not reply')),2000);
                ws.addEventListener('message',reply);ws.addEventListener('close',lost);
                ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true}}));
            });
        }
        return {evaluate,close};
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
const gestureMode = () => shell('cmd','overlay','list','--user','0').split('\n')
    .some(line=>line.trim()==='[x] com.android.internal.systemui.navbar.gestural');
async function probe(kind) {
    if (kind!=='key' && !gestureMode()) return {kind,result:'INCONCLUSIVE_GESTURE_MODE'};
    shell('am','force-stop',pkg);
    shell('am','start','-W','-n',component);
    if (!await ready(()=>evaluate('window.Capacitor?.getPlatform?.()==="android" && !!window.game?.authResolved && '+home),18000)) {
        return {kind,result:'INCONCLUSIVE_HOME_STARTUP',os:focus()};
    }
    const token=randomUUID();
    await evaluate(`(() => {window.__studioQA={token:${JSON.stringify(token)},count:0};
      window.addEventListener('domino-android-back',()=>window.__studioQA.count++);
      document.querySelector('#account-btn')?.click();return true;})()`);
    if(!await ready(()=>evaluate(profile))) return {kind,result:'INCONCLUSIVE_PROFILE_SETUP',os:focus()};
    const before=focus();
    if (before.activity!==true || before.input!==true) return {kind,before,result:'INCONCLUSIVE_SETUP_FOCUS'};
    if(kind==='key') shell('input','keyevent','KEYCODE_BACK');
    else {
        // Only portrait: wm size is not the rotated touch coordinate space.
        if(!await evaluate('innerWidth < innerHeight')) return {kind,result:'INCONCLUSIVE_ORIENTATION'};
        const dims=[...shell('wm','size').matchAll(/(?:Physical|Override) size: (\d+)x(\d+)/g)].at(-1);
        if(!dims) return {kind,result:'INCONCLUSIVE_DISPLAY'};
        const w=Number(dims[1]), h=Number(dims[2]), x=kind==='left'?2:w-3, y=Math.round(h*.42);
        shell('input','touchscreen','swipe',String(x),String(y),String(kind==='left'?Math.round(w*.4):Math.round(w*.6)),String(y),'330');
    }
    await delay(650);
    let after=focus();
    if (after.activity!==true || after.input!==true) {await delay(700);after=focus();}
    const obs=await ready(()=>evaluate(`({documentSame:window.__studioQA?.token===${JSON.stringify(token)},callbacks:window.__studioQA?.count,rootVisible:${home},profileVisible:${profile}})`),4500) || {};
    return {kind,before,after,...obs,result:assessNativeBack({before,after,...obs})};
}
console.log(JSON.stringify({suite:'native-studio-back',api:shell('getprop','ro.build.version.sdk'),source:'adb injection on emulator, not a physical gesture'}));
let success=true;
for (const kind of ['key','left','right']) {
    let row;
    try {row=await probe(kind);} catch(e) {row={kind,result:'INCONCLUSIVE_PROBE',error:e.name};}
    console.log(JSON.stringify(row)); if(row.result!=='PASS') success=false;
}
process.exitCode=success?0:1;
