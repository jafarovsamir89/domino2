import Link from "next/link";
import { AdminFrame } from "../../components/admin-frame";
import { EconomyEditForm } from "../../components/economy-edit-form";
import { fetchAuthedApiResult } from "../../lib/server-api";
import { accessGate, Failure, Pager, Table } from "./records";
import { coins, dateText, offsetOf, percent, pick, stakeStatus, urlWith } from "./record-utils";
import type {Config,Stake} from "./edits";
import s from "./records.module.css";

export const dynamic="force-dynamic";
type Metrics={wallets:number;coinsInCirculation:number;coinsReserved:number;ledgerEntries:number;activeStakeTables:number};
type Overview={metrics:Metrics;config:Config|null};
type Wallets={items:{id:string;playerId:string;displayName:string;balance:number;reserved:number;updatedAt:string}[];pagination:{hasMore:boolean}};
type Stakes={reservedCount:number;stakes:Stake[];reservations:{id:string;playerId:string;roomId:string;stakeAmount:number;status:string;reservedAt:string;player:{displayName:string};stakeTable:{title:string}|null}[]};
export default async function EconomyPage({searchParams}:{searchParams:Promise<{query?:string;offset?:string}>}) {
  const p=await searchParams, query=pick(p.query), size=25, offset=offsetOf(p.offset,size), href=urlWith("/economy",{query},offset);
  const gate=await accessGate(href); if(gate) return gate;
  const [overview,wallets,stakes]=await Promise.all([
    fetchAuthedApiResult<Overview>("/admin/economy/overview"),
    fetchAuthedApiResult<Wallets>("/admin/economy/wallets?"+new URLSearchParams({query,limit:String(size),offset:String(offset)})),
    fetchAuthedApiResult<Stakes>("/admin/economy/stakes")
  ]);
  const metrics=overview.data?.metrics, config=overview.data?.config;
  const labels: [keyof Metrics,string][]=[["coinsInCirculation","Доступные монеты"],["coinsReserved","Монеты в резерве"],["wallets","Кошельки"],["ledgerEntries","Записи по кошелькам"],["activeStakeTables","Активные тарифы"]];
  return <AdminFrame active="economy" title="Экономика" description="Доступные монеты и резерв считаются отдельно." actions={<Link href="/audit?action=economy">Изменения администраторов →</Link>}>
    {metrics&&labels.every(([k])=>Number.isFinite(metrics[k]))?<section className="ops-metrics" aria-label="Сводка экономики">{labels.map(([key,label])=><div className="ops-metric" key={key}><span>{label}</span><strong>{coins(metrics[key])}</strong></div>)}</section>:<Failure retry={href} status={overview.status}/>}
    <section className="ops-section"><h2>Кошельки игроков</h2><form action="/economy" method="get" className={s.tools}>
      <label className={s.field}>Имя, ID или почта игрока<input type="search" name="query" defaultValue={query} maxLength={150}/></label>
      <button className="ops-action" type="submit">Найти</button>{query&&<Link href="/economy">Сбросить</Link>}
    </form>
    {!Array.isArray(wallets.data?.items)?<Failure retry={href} status={wallets.status}/>:<>
      {wallets.data.items.length?<><p className="ops-note">Сначала недавно обновлённые. Время по Баку.</p>
        <Table name="Кошельки игроков" headers={["Игрок","Доступно","В резерве","Обновлён"]}>
        {wallets.data.items.map(w=><tr key={w.id}><td><Link href={"/economy/wallets/"+encodeURIComponent(w.playerId)}>{w.displayName||"Без имени"}</Link><small>{w.playerId}</small></td><td>{coins(w.balance)}</td><td>{coins(w.reserved)}</td><td>{dateText(w.updatedAt)}</td></tr>)}</Table></>
       :<p>{offset?"На этой странице нет кошельков.":query?"По этому запросу кошельков нет.":"Кошельков пока нет."}</p>}
      <Pager path="/economy" filters={{query}} offset={offset} size={size} count={wallets.data.items.length} more={wallets.data.pagination?.hasMore===true}/>
    </>}</section>
    <section className="ops-section"><h2>Резервы столов</h2>
      {!Array.isArray(stakes.data?.reservations)?<Failure retry={href} status={stakes.status}/>:<>
       <p className="ops-note">Сейчас в резерве: {coins(stakes.data.reservedCount)} записей. Ниже до 50 последних, включая завершённые. Время по Баку.</p>
       {stakes.data.reservations.length?<Table name="Последние резервы" headers={["Игрок и стол","Взнос","Состояние","Создан"]}>
       {stakes.data.reservations.map(r=><tr key={r.id}><td><Link href={"/players/"+encodeURIComponent(r.playerId)}>{r.player?.displayName||r.playerId}</Link><small>{r.stakeTable?.title || "Без тарифа"} · {r.roomId}</small></td><td>{coins(r.stakeAmount)}</td><td>{stakeStatus[r.status]||r.status}</td><td>{dateText(r.reservedAt)}</td></tr>)}</Table>:<p>Резервов ещё нет.</p>}
      </>}</section>
    <section className="ops-section"><h2>Настройки экономики</h2>
      {config?.id&&Array.isArray(config.dailyRewards)?<details><summary>Комиссия матчей: {percent(config.matchCommissionBps)} · Ежедневные награды</summary><EconomyEditForm edit={{kind:"config",target:{id:config.id,matchCommissionBps:config.matchCommissionBps,dailyRewards:config.dailyRewards}}}/></details>:<Failure retry={href} status={overview.status}/>}
    </section>
    <section className="ops-section"><h2>Тарифы столов</h2>
      {!Array.isArray(stakes.data?.stakes)?<Failure retry={href} status={stakes.status}/>:stakes.data.stakes.length?<ul className={s.entries}>{stakes.data.stakes.map(t=><li className={s.entry} key={t.id}>
      <details><summary><strong>{t.title}</strong> · {coins(t.stakeAmount)} монет · {percent(t.commissionBps)} · {t.isActive?"Доступен":"Скрыт"}</summary><p className={s.compact}>Ключ: {t.key} · ID: {t.id}{t.isFree?" · Бесплатный стол":""}</p>
      {t.id&&t.key?<EconomyEditForm edit={{kind:"stake",target:{id:t.id,key:t.key,title:t.title,stakeAmount:t.stakeAmount,commissionBps:t.commissionBps,isFree:t.isFree,isActive:t.isActive,sortOrder:t.sortOrder}}}/>:<p>Идентификатор не подтверждён. Изменения недоступны.</p>}</details></li>)}</ul>:<p>Тарифов пока нет.</p>}
    </section>
  </AdminFrame>;
}
