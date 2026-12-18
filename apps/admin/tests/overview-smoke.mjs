/** Standalone loopback test: starts a synthetic read-only API, this Next app and Chromium.
 * From repo root: node apps/admin/tests/overview-smoke.mjs. BROWSER_BIN is optional.
 * Optional ADMIN_SNAPSHOT_DIR saves fixture-only screenshots. ADMIN_TEST_FULL_QUEUE=1 also
 * exercises the native moderation queue after its UI branch is integrated.
 * No production credentials, accounts or database required. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const admin = fileURLToPath(new URL("../", import.meta.url));
const bind = s => new Promise((r,j) => s.once("error",j).listen(0,"127.0.0.1",()=>r(s.address().port)));
const close = s => new Promise(r => s.close(r));
let reads = 0, dataStatus = 200, sessionError = false;
const api = http.createServer((req,res) => {
  function send(status,obj) { res.writeHead(status,{"Content-Type":"application/json"}); res.end(obj === undefined ? "" : JSON.stringify(obj)); }
  if(req.method !== "GET") return send(405,{});
  const url = new URL(req.url,"http://local").pathname, role = req.headers.cookie?.match(/(?:^|; )fixture=(admin|player)(?:;|$)/)?.[1];
  if(url === "/api/platform/session") return sessionError ? send(503,{}) : send(200,role ? {session:{id:"fixture",expiresAt:"2099-01-01"},user:{id:"operator",name:"Тестовый оператор",role,email:"test@example.invalid"}} : undefined);
  if(url === "/api/admin/overview") {
    reads++; if(role !== "admin") return send(403,{});
    return dataStatus !== 200 ? send(dataStatus,{}) : send(200,{metrics:{players:43,reportsOpen:0,bansActive:2}});
  }
  if(url === "/api/admin/reports"){
    if(role!=="admin")return send(403,{});
    const resolved = new URL(req.url,"http://local").searchParams.get("status")==="resolved";
    return send(200,{items:resolved?[{id:"demo-report",reason:"Сообщение за столом отправилось дважды.",status:"resolved",
      createdAt:"2026-12-18T09:20:00Z",resolvedAt:"2026-12-18T09:45:00Z",reporter:{id:"demo-1",displayName:"Демо-игрок 1"},
      target:{id:"demo-2",displayName:"Демо-игрок 2"},match:{id:"DEMO-14",mode:"Telefon",roomId:"TEST-5"}}]:[]});
  }
  if(url === "/game/api/realtime/summary") return send(200,{counts:{connected:3,rooms:1},players:[{sessionId:"demo-seat",displayName:"Тестовый игрок",isPlaying:true,roomCode:"TEST-5"}],rooms:[{roomId:"room",roomCode:"TEST-5",gameActive:true,connectedPlayers:3}]});
  if(url === "/api/realtime/summary") return send(503,{});
  return send(404,{});
});
let next, browser;
try {
  const apiPort = await bind(api), probe = http.createServer(), appPort = await bind(probe);
  await close(probe);
  const base = 'http://127.0.0.1:'+appPort, upstream = 'http://127.0.0.1:'+apiPort;
  next = spawn(process.execPath,[require.resolve("next/dist/bin/next"),"dev","--hostname","127.0.0.1","--port",String(appPort)],{
    cwd:admin,env:{...process.env,NEXT_TELEMETRY_DISABLED:"1",NEXT_PUBLIC_API_URL:upstream+"/api",GAME_SERVER_URL:upstream+"/game",NEXT_PUBLIC_BETTER_AUTH_URL:upstream},stdio:["ignore","pipe","pipe"]});
  let log=""; next.stdout.on("data",v=>log=(log+v).slice(-9000));next.stderr.on("data",v=>log=(log+v).slice(-9000));
  let ready=false;
  for(let i=0;i<100;i++){if(next.exitCode!==null)throw Error(log);try{const r=await fetch(base+"/login");if(r.status===200){ready=true;break;}if(r.status===500)throw Error(log);}catch(e){if(String(e).includes("error")&&log.includes(" ⨯ "))throw Error(log);}await new Promise(r=>setTimeout(r,300));}
  assert.ok(ready,"Next not ready: "+log);
  browser=await chromium.launch({executablePath:process.env.BROWSER_BIN || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,headless:true,args:["--no-sandbox"]});
  const ctx=await browser.newContext({viewport:{width:390,height:844}});
  await ctx.route("**/*",r=>new URL(r.request().url()).hostname==="127.0.0.1"?r.continue():r.abort());
  const page=await ctx.newPage(); const heading = text => page.getByRole("heading",{name:text,exact:true}).waitFor();
  async function screenshot(name) {
    const dir=process.env.ADMIN_SNAPSHOT_DIR;if(!dir)return;
    await mkdir(dir,{recursive:true});
    // Dev indicator is not present in production builds; keep screenshots about the tested UI.
    await page.screenshot({path:join(dir,name+"-synthetic.png"),fullPage:true,style:"nextjs-portal{visibility:hidden}"});
  }
  await page.goto(base+"/"); await heading("Войти в аккаунт"); assert.equal(new URL(page.url()).pathname,"/login");
  await screenshot("login-mobile");
  assert.equal(await page.getByLabel("Пароль",{exact:true}).count(),1);console.log("PASS anonymous root to login, accessible form");
  await page.goto(base+"/dashboard");await heading("Нужен вход");assert.equal(reads,0);
  await ctx.addCookies([{name:"fixture",value:"player",url:base}]);await page.reload();await heading("Доступ ограничен");assert.equal(reads,0);
  console.log("PASS signed-out/non-admin: no overview read");
  await ctx.addCookies([{name:"fixture",value:"admin",url:base}]);await page.goto(base+"/");await heading("Обзор");
  const reports=page.locator("a.ops-metric").filter({hasText:"Открытые жалобы"});assert.equal(await reports.locator("strong").innerText(),"0");
  await page.getByText("Источник недоступен",{exact:true}).waitFor();
  await page.getByText("Список столов (1)",{exact:true}).click();await page.getByText(/^TEST-5 · Идёт партия/).waitFor();
  await page.getByText("Сессии игроков (1)",{exact:true}).click();await page.getByText(/Тестовый игрок/).waitFor();
  await page.getByText("Меню",{exact:true}).click();const nav=page.getByRole("navigation",{name:"Управление"});
  await nav.getByRole("link",{name:"Игроки",exact:true}).waitFor();assert.equal(await nav.locator('a[aria-current="page"]').innerText(),"Обзор");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"mobile horizontal overflow");
  console.log("PASS admin overview: genuine zero, independent presence sources, rooms, mobile menu");
  if (process.env.ADMIN_SNAPSHOT_DIR) {
    await page.getByText("Меню",{exact:true}).click();
    await screenshot("overview-mobile");
    await page.setViewportSize({width:1280,height:820});
    await screenshot("overview-desktop");
  }
  dataStatus=503;await page.getByRole("button",{name:"Обновить данные",exact:true}).click();await page.getByText("Сводка недоступна",{exact:true}).waitFor();assert.equal(await reports.locator("strong").innerText(),"Нет данных");
  dataStatus=403;await page.reload();await page.getByText("Нет доступа к сводке",{exact:true}).waitFor();
  await page.setViewportSize({width:1280,height:800});await page.getByRole("navigation",{name:"Управление"}).getByRole("link",{name:"Экономика"}).waitFor();
  sessionError=true;await page.reload();await heading("Не удалось проверить доступ");
  if (process.env.ADMIN_TEST_FULL_QUEUE === "1") {
    dataStatus=200;sessionError=false;await page.goto(base+"/dashboard");
    await page.locator("a.ops-metric").filter({hasText:"Открытые жалобы"}).click();await heading("Жалобы");
    await page.getByText("Открытых жалоб нет",{exact:true}).waitFor();
    await page.goto(base+"/reports?status=resolved");await page.getByText("Сообщение за столом отправилось дважды.",{exact:true}).waitFor();
    assert.equal(await page.getByRole("link",{name:"Демо-игрок 2"}).getAttribute("href"),"/players/demo-2");
    await screenshot("reports-desktop");console.log("PASS dashboard to moderation queue, genuine empty state and resolved case");
  }
  console.log("PASS refresh; overview outage vs zero, 403, desktop navigation; session outage distinct from denial");
} finally {
  await browser?.close();if(next?.pid)next.kill("SIGTERM");api.closeAllConnections();await close(api);
}
