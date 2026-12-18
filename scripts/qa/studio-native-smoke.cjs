const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const WebSocket = require('ws');
const navMode = (overlay) => assert(script('cmd','overlay','list','--user','0').split('\n').some(s => s.trim() === '[x] com.android.internal.systemui.navbar.'+overlay), 'Expected active '+overlay+' navigation');
const pkg = 'az.simplesoft.dominotelefon.studio';
const comp = pkg + '/az.simplesoft.dominotelefon.MainActivity';
function ad(...args) {
  return execFileSync('adb', args,
    {encoding:'utf8', timeout:25000, maxBuffer:4e6}).trim();
}
function script(...args) { return ad('shell', ...args); }
const sleep = ms => new Promise(r => setTimeout(r,ms));
async function until(fn,label,timeout=22000){
  const stop = Date.now()+timeout;
  let last;
  do {
    try { last=await fn(); if(last) return last; } catch (e) { last=e.message; }
    await sleep(350);
  } while(Date.now()<stop);
  throw Error('Timeout: '+label+' (last: '+last+')');
}
const fg = () => script('dumpsys','activity','activities').split('\n').some(s => /topResumedActivity|mResumedActivity/.test(s)&&s.includes(pkg));
async function init(){
  const pid=await until(()=>script('pidof',pkg).split(' ')[0],'app PID');
  ad('forward','tcp:19221','localabstract:webview_devtools_remote_'+pid);
  const ep = await until(async () => {
    const response = await fetch('http://127.0.0.1:19221/json/list');
    const pages = await response.json();
    return pages.find(p=>p.url?.startsWith('https://studio-domino.localhost'));
  }, 'native WebView CDP', 45000);
  const ws = new WebSocket(ep.webSocketDebuggerUrl, { handshakeTimeout:10000 });
  await new Promise((ok,no)=>{ws.on('open',ok); ws.on('error',no);});
  let i=0;
  const pending = new Map;
  const errors=[];
  ws.on('message', str=>{
    const m=JSON.parse(str);
    if(m.id){
      const job=pending.get(m.id); if(!job)return;
      clearTimeout(job.timer);pending.delete(m.id);
      if(m.error)job.reject(Error(m.error.message));else job.resolve(m.result);
    } else if(m.method==='Runtime.exceptionThrown') errors.push(m.params.exceptionDetails);
  });
  function msg(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=++i;
      const timer=setTimeout(()=>{pending.delete(id); reject(Error('CDP timeout: '+method));},10000);
      pending.set(id,{resolve,reject,timer});
      ws.send(JSON.stringify({id,method,params}));
    });
  }
  async function evalJs(expression){
    const result=await msg('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  const esc = JSON.stringify;
  const visExpression = sel => `(() => { const e = document.querySelector(${esc(sel)}); return !!e && !e.closest('[inert], [hidden], .is-hidden') && getComputedStyle(e).visibility==='visible' && !!e.getClientRects().length; })()`;
  function visible(sel){return evalJs(visExpression(sel));}
  function show(sel){return until(()=>visible(sel),'visible '+sel);}
  function hide(sel){return until(async()=>!await visible(sel),'hidden '+sel);}
  async function tap(sel){
    await show(sel);
    const p=await evalJs(`(() => { const e=document.querySelector(${esc(sel)}); e.scrollIntoView({block:'center',inline:'center'}); let b=e.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2}; })()`);
    await msg('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[p]});
    await sleep(110);
    await msg('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await sleep(240);
  }
  await msg('Runtime.enable');
  await until(()=>evalJs('!!window.game?.authResolved && window.Capacitor?.getPlatform?.() === "android"'), 'Domino auth settled in Android WebView',45000);
  return {ws,evalJs,visible,show,hide,tap,errors,ep};
}
const raw = script('wm','size').match(/(?:Physical|Override) size: (\d+)x(\d+)/g).at(-1);
const [W,H] = raw.split(': ')[1].split('x').map(Number);
async function back(kind='key'){
  if(kind==='key') script('input','keyevent','KEYCODE_BACK');
  else if(kind==='left') script('input','touchscreen','swipe','2',String(Math.round(H*.42)),String(Math.round(W*.42)),String(Math.round(H*.42)),'380');
  else if(kind==='right') script('input','touchscreen','swipe',String(W-3),String(Math.round(H*.42)),String(Math.round(W*.58)),String(Math.round(H*.42)),'380');
  else throw Error('Unknown Back source: '+kind);
  await sleep(650);
}
let failed=0;
async function test(name,fn){
  try{await fn();console.log('PASS '+name);}
  catch(e){failed++;console.log('FAIL '+name+' | '+e.stack); }
}
const snap=(name)=>fs.writeFileSync(__dirname+'/'+name+'.png',execFileSync('adb',['exec-out','screencap','-p']));
(async()=>{
  script('cmd','overlay','enable-exclusive','--category','com.android.internal.systemui.navbar.gestural');
  navMode('gestural');
  script('settings','put','secure','show_ime_with_hard_keyboard','1');
  script('am','start','-W','-n',comp);
  await until(fg,'app foreground');
  const q=await init();
  const {ws,evalJs,visible,show,hide,tap,errors}=q;
  console.log(JSON.stringify({target:q.ep.url,physical:[W,H],version:script('dumpsys','package',pkg).split('\n').filter(l=>l.includes('versionCode=')||l.includes('versionName=')).map(l=>l.trim()),native:await evalJs('navigator.userAgent')}));
  const root='#start-screen.active', game='#game-screen.active', field='#account-name-modal-input';
  const currentState=()=>evalJs('JSON.stringify({active:window.game.gameActive,hand:window.game.hands[window.game.humanPlayerIndex]?.map(t=>t.id), board:window.game.board?.nodes?.length})');
  try {
    await show(root);
    await evalJs("window.nativeBackEvents=0; window.addEventListener('domino-android-back',()=>window.nativeBackEvents++);");
    const events=()=>evalJs('window.nativeBackEvents');
    await test('left, right gestures and Back key stay at menu', async()=>{
      for(const kind of ['left','right','left','right']){const before=await events();await back(kind);assert.equal(await events(),before+1,'Exactly one native callback for '+kind);assert(fg(),'Activity lost foreground using '+kind);await show(root);}
    });
    await test('Back works from a 3-button navigation bar',async()=>{
      script('cmd','overlay','enable-exclusive','--category','com.android.internal.systemui.navbar.threebutton');
      await sleep(1000);
      navMode('threebutton');
      try { if(await visible('#studio-tester-login')) await tap('#studio-tester-login'); await tap('#account-btn'); await show('#account-modal'); script('uiautomator','dump','/data/local/tmp/native-navbar.xml');
        const node=script('cat','/data/local/tmp/native-navbar.xml').match(/<node[^>]*resource-id="com.android.systemui:id\/back"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
        assert(node,'SystemUI Back button bounds');
        script('input','tap',String(Math.round((Number(node[1])+Number(node[3]))/2)),String(Math.round((Number(node[2])+Number(node[4]))/2)));
        await hide('#account-modal');assert(fg()); }
      finally {script('cmd','overlay','enable-exclusive','--category','com.android.internal.systemui.navbar.gestural');}
    });
    await test('gift preview → gift catalog → skin shop → menu, one layer per gesture',async()=>{
      if(await visible('#studio-tester-login')) await tap('#studio-tester-login');
      await until(()=>evalJs('window.game.accountOnline'),'Studio tester sign in');
      await tap('#start-cosmetics-shop-btn');
      await tap('#cosmetics-gifts-open');
      await tap('#gift-shop-dialog [data-gift-key="gift_003"]');
      await tap('#gift-preview-still');
      await show('#gift-opening[open]');
      for(const [kind,closed,kept] of [['left','#gift-opening[open]','#gift-shop-dialog[open]'],['right','#gift-shop-dialog[open]','#cosmetics-shop-modal'],['left','#cosmetics-shop-modal',root]]){
        await back(kind); await hide(closed);await show(kept);assert(fg());
      }
    });
    await test('open native keyboard, preserve typed name on first Back; second Back closes only editor',async()=>{
      await tap('#account-btn');
      await tap('#account-edit-name-btn');
      await tap(field);
      const ime=()=>/mInputShown=true/.test(script('dumpsys','input_method'));
      await until(ime,'IME physically displayed');
      script('input','text','SMOKE');
      const value=await evalJs('document.querySelector('+JSON.stringify(field)+').value');
      assert(value.includes('SMOKE'),'text typed via native IME/input');
      await back('left');
      await until(()=>!ime(),'IME hidden on Back swipe');
      await show('#account-name-modal');
      assert.equal(await evalJs('document.querySelector('+JSON.stringify(field)+').value'),value);
      await back('right'); await hide('#account-name-modal'); await show('#account-modal');
      await back('left');await hide('#account-modal');await show(root);assert(fg());
    });
    await test('friends → chat → emoji picker; Back unwinds each nested layer',async()=>{
      await tap('#open-social-btn');
      await tap('#social-friends-panel .friend-card .message-action-btn');
      await show('#social-chats-panel');
      await tap('.composer-emoji-btn');
      await show('.chat-emoji-picker');
      await back('left'); await hide('.chat-emoji-picker'); await show('#social-chats-panel');
      await back('right'); await hide('#social-chats-panel'); await show('#social-center-modal');
      await back('left'); await hide('#social-center-modal'); assert(fg());
    });
    await test('board Back opens in-game menu; Back resumes without quitting',async()=>{
      await tap('[data-testid="guest-play"]');
      await show(game); await show('#player-hand .tile');
      await back('left');await show('#menu-resume');assert((await evalJs('window.game.gameActive')));
      await back('right');await hide('#menu-resume');await show(game);assert(fg());
    });
    await test('native Home backgrounds the app and resume restores the same hand',async()=>{
      await show(game);
      const state=JSON.parse(await currentState());
      script('input','keyevent','KEYCODE_HOME');
      await until(()=>!fg(),'app background after Home');
      script('am','start','-W','-n',comp);
      await until(fg,'foreground on re-open');
      await show(game);
      assert.equal((JSON.parse(await currentState())).active,true);
      assert.deepEqual((JSON.parse(await currentState())).hand,state.hand);
    });
    await test('rotate portrait → landscape → portrait without losing match',async()=>{
      await show(game);
      const portrait=await evalJs('[innerWidth,innerHeight]');
      try {
        script('cmd','window','user-rotation','lock','1');
        await until(async()=> {const r=await evalJs('[innerWidth,innerHeight]');return r[0]>r[1];},'landscape Android change');
        await show(game);
        assert.equal(await evalJs('window.game.gameActive'),true);
      } finally { script('cmd','window','user-rotation','lock','0'); }
      await until(async()=>{const r=await evalJs('[innerWidth,innerHeight]'); return r[0]===portrait[0]&&r[1]===portrait[1];},'portrait Android change');
      await show(game);assert(fg());
    });
    snap('fixed-native-game-final');
    const fatal=script('logcat','-d','-b','crash').split('\n').filter(l=>l.includes(pkg));
    console.log(JSON.stringify({fatalCrashes:fatal,uncaughtJs:errors.map(e=>e.exception?.description||e.text),failed}));
    process.exitCode = failed || fatal.length || errors.length ? 1 : 0;
  } finally {ws.terminate();}
})().catch(err=>{console.error(err);process.exit(1)});
