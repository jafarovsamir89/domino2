/**
 * Fixture-only smoke for the real Next moderation screens. From the repository root:
 * BROWSER_BIN=/path/to/chrome node apps/admin/tests/moderation-smoke.cjs
 * Omit BROWSER_BIN for Playwright's Chromium. Requires installed project dependencies.
 * Only loopback servers are started. All four simulated writes go to in-memory fixture rows.
 */
const http = require('node:http'), assert = require('node:assert/strict');
const {chromium,expect} = require('@playwright/test');
const {spawn} = require('node:child_process'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const adminPath = path.resolve(__dirname,'..');
let base, api, next, work, logs = '';
const listen = server => new Promise((r,j) => server.once('error',j).listen(0,'127.0.0.1',()=>r(server.address().port)));
const close = server => new Promise(r => server.close(r));
const t='2024-06-01T10:20:00.000Z', p={id:'player-fixture',displayName:'Тестовый игрок'}, a={id:'author-fixture',displayName:'Тестовый автор'};
let failure=0, guest=false, writes=[], reads=[], failWrite=false, delay=0;
const samples={
 reports:[{id:'sample-r',reason:'Причина из теста',createdAt:t,status:'open',match:null,reporter:a,target:p,resolvedAt:null}],
 feedback:[{id:'sample-f',category:'bug',status:'new',message:'Сбой после тестового хода.',player:null,createdAt:t,resolvedAt:null,resolvedByUser:null,contactEmail:'test@example.invalid',appVersion:'2.0',locale:'az'}],
 bans:[
 {id:'sample-active',player:p,reason:'Проверка бессрочной',expiresAt:null,createdAt:t,revokedAt:null,createdByUser:{name:'Тест-модератор'}},
 {id:'sample-expired',player:p,reason:'Проверка истёкшей',expiresAt:'2024-07-01T01:00:00Z',createdAt:t,revokedAt:null},
 {id:'sample-revoked',player:p,reason:'Проверка снятой',expiresAt:null,createdAt:t,revokedAt:t,revokedByUser:{name:'Тест-модератор'}}],
};
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,api), seg=u.pathname.split('/'), kind=seg[2], id=seg[3];
  const reply=(status,val)=>{res.writeHead(status,{'content-type':'application/json','access-control-allow-origin':base,'access-control-allow-credentials':'true','access-control-allow-methods':'GET,PATCH,OPTIONS','access-control-allow-headers':'Content-Type'});res.end(JSON.stringify(val));};
  if(req.method==='OPTIONS')return reply(200,{});
  if(u.pathname==='/platform/session')return reply(200,guest?null:{user:{id:'staff-fixture',name:'Тест',role:'admin'},session:{id:'test-session'}});
  if(!samples[kind])return reply(404,{});
  if(req.method==='GET'){
    reads.push(u.toString());
    const ms=delay;if(ms)await new Promise(r=>setTimeout(r,ms));
    if(failure)return reply(failure,{message:'fixture failure'});
    const s=u.searchParams.get('status'),q=(u.searchParams.get('query')||'').toLowerCase();
    return reply(200,{items:samples[kind].filter(row=> (s==='all'||(kind==='bans'?(row.revokedAt?'revoked':row.expiresAt?'expired':'active'):row.status)===s) && JSON.stringify(row).toLowerCase().includes(q))});
  }
  if(req.method==='PATCH'){
    let body='';for await(const b of req)body+=b;
    writes.push({path:u.pathname,json:body?JSON.parse(body):null});
    if(failWrite)return reply(503,{});
    const row=samples[kind].find(r=>r.id===id);if(!row)return reply(404,{});
    if(kind==='bans')row.revokedAt=new Date().toISOString();else{row.status=JSON.parse(body).status;row.resolvedAt=new Date().toISOString()}
    return reply(200,{[kind==='bans'?'ban':kind==='feedback'?'feedback':'report']:row});
  }
  return reply(405,{});
});
const url=(path)=>base+path;let browser;let n=0;function ok(msg){n++;console.log('PASS',n,msg)};
(async()=>{
 const apiPort = await listen(server);
 api = 'http://127.0.0.1:' + apiPort;
 const probe = http.createServer(); const uiPort = await listen(probe); await close(probe);
 base = 'http://127.0.0.1:' + uiPort;
 // Own the build directory: never overwrite another running app's .next or load .env files.
 work = await fs.mkdtemp(path.join(os.tmpdir(), 'domino-moderation-smoke-'));
 for(const name of ['app','components','lib','package.json','next.config.ts','tsconfig.json','next-env.d.ts','global.d.ts']) {
   await fs.cp(path.join(adminPath,name),path.join(work,name),{recursive:true});
 }
 const deps = path.dirname(path.dirname(require.resolve('next/package.json')));
 await fs.symlink(deps,path.join(work,'node_modules'),'junction');
 next = spawn(process.execPath,[require.resolve('next/dist/bin/next'),'dev','--hostname','127.0.0.1','--port',String(uiPort)],{
   cwd:work,env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_API_URL:api,NEXT_PUBLIC_GAME_SERVER_URL:api},
   stdio:['ignore','pipe','pipe']
 });
 let ready=false;for(const stream of [next.stdout,next.stderr])stream.on('data',chunk=>{
   logs=(logs+chunk.toString()).slice(-5000);if(logs.includes('Ready in'))ready=true;
 });
 for(let i=0;i<600&&!ready&&next.exitCode===null;i++)await new Promise(r=>setTimeout(r,200));
 assert.ok(ready,'Next did not start: '+logs);
 browser=await chromium.launch({executablePath:process.env.BROWSER_BIN || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-gpu']});
 const ctx=await browser.newContext({viewport:{width:360,height:800},locale:'ru-RU'});const page=await ctx.newPage();page.on('pageerror', e=>console.error('browser:',e.message));
 await ctx.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
 page.setDefaultTimeout(28000);page.setDefaultNavigationTimeout(120000);
 const open=async p=> {await page.goto(url(p),{waitUntil:'load'});};
 const visible=async (el)=>await expect(el).toBeVisible({timeout:60000});
 const txt=(s)=>page.getByText(s,{exact:true});
 await open('/reports');const card=page.locator('#report-sample-r');
 await visible(card);await visible(txt('Причина из теста'));await visible(card.getByText('Тестовый автор'));assert.equal(await card.locator('h2 a').getAttribute('href'),'/players/player-fixture');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);ok('жалоба: автор, цель, текст, ссылка, ширина 360');
 await card.getByRole('button',{name:'Отклонить'}).click();await visible(card.getByRole('button',{name:'Отмена'}));assert.equal(writes.length,0);
 await card.getByRole('button',{name:'Отмена'}).click();await expect(card.getByRole('button',{name:'Отклонить'})).toBeFocused();assert.equal(writes.length,0);ok('открыть и отменить, фокус вернулся, записей нет');
 await card.getByRole('button',{name:'Закрыть как решённую'}).click();await card.getByRole('button',{name:'Подтвердить'}).click();
 await visible(txt('Открытых жалоб нет'));assert.deepEqual(writes[0],{path:'/admin/reports/sample-r',json:{status:'resolved'}});ok('одна локальная PATCH → очередь обновилась');
 await page.getByRole('combobox').selectOption('all');await page.getByRole('button',{name:'Показать'}).click();
 await visible(txt('Решена'));assert.equal(await card.getByRole('button').count(),0);ok('закрытая жалоба без повторного решения');
 await page.getByRole('searchbox').fill('пустой фильтр');await page.getByRole('button',{name:'Показать'}).click();await visible(txt('Жалобы не найдены'));await visible(page.getByRole('link',{name:'Сбросить'}));ok('поиск, пустая выборка и сброс');
 failure=503;await open('/reports?status=all&query=test');await visible(txt('Не удалось загрузить список'));assert.equal(await page.getByRole('link',{name:'Загрузить ещё раз'}).getAttribute('href'),'/reports?status=all&query=test');ok('недоступный API отличим от пустого списка, фильтр сохранён');
 failure=403;await open('/bans');await visible(txt('Нет доступа к списку'));ok('403 отличается от ошибки загрузки');failure=0;
 await open('/bans?status=all#ban-sample-expired');const expired=page.locator('#ban-sample-expired'),revoked=page.locator('#ban-sample-revoked'),active=page.locator('#ban-sample-active');
 await visible(expired.getByText('Срок истёк'));assert.equal(await expired.getByRole('button').count(),0);await visible(revoked.getByText('Снята',{exact:true}).first());assert.equal(await revoked.getByRole('button').count(),0);
 await visible(active.getByText('Без срока'));await visible(active.getByText('Тест-модератор'));ok('снятые, истёкшие и бессрочные; защищённые действия и якоря');
 await active.getByRole('button',{name:'Снять блокировку'}).click();assert.equal(writes.length,1);await active.getByRole('button',{name:'Подтвердить'}).click();
 await expect(active.getByRole('button',{name:'Снять блокировку'})).toHaveCount(0);assert.equal(writes[1].path,'/admin/bans/sample-active/revoke');ok('снятие только после подтверждения, тестовый PATCH');
 await open('/bans?status=expired');await visible(expired);assert.equal(await page.locator('article').count(),1);ok('фильтр по истечению срока');
 await open('/feedback');const feedback=page.locator('#feedback-sample-f');await visible(feedback.getByText('Ошибка',{exact:true}));await visible(txt('Профиль не привязан'));await feedback.locator('summary').click();await visible(txt('test@example.invalid'));await visible(txt('2.0'));ok('обращение без профиля, категория, версия, контакт и локаль');
 failWrite=true;await feedback.getByRole('button',{name:'Отклонить'}).click();await feedback.getByRole('button',{name:'Подтвердить'}).click();
 await visible(feedback.getByRole('alert'));await visible(feedback.getByRole('button',{name:'Обновить список'}));assert.equal(writes[2].json.status,'rejected');assert.equal(samples.feedback[0].status,'new');ok('неподтверждённая запись не показана сохранённой');failWrite=false;
 await feedback.getByRole('button',{name:'Обновить список'}).click();await feedback.getByRole('button',{name:'Отклонить'}).click();await feedback.getByRole('button',{name:'Подтвердить'}).click();await visible(txt('Новых обращений нет'));ok('локальное отклонение обращения и обновление');
 guest=true;const before=reads.length;await open('/reports');await visible(txt('Нужен вход'));assert.equal(reads.length,before);ok('без сессии запрос жалоб не выполняется');
 guest=false;delay=1200;const flow=await fetch(url('/reports?status=all'));const html=await flow.text();assert.ok(html.includes('Загружается список: '));assert.ok(html.includes('Причина из теста'));ok('поток HTML содержит состояние загрузки и окончательный список при задержке');
 console.log(n,'browser scenarios, mutations (fixture only):',writes.length);
})().catch(e=>{console.error(e,logs);process.exitCode=1}).finally(async()=>{
 await browser?.close();
 if(next && next.exitCode===null && !next.signalCode) {
   const stopped = new Promise(r=>next.once('exit',r));next.kill('SIGTERM');await stopped;
 }
 if(server.listening){server.closeAllConnections();await close(server);}
 if(work)await fs.rm(work,{recursive:true,force:true});
});
