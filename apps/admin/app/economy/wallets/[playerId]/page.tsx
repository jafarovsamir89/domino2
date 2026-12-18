import Link from "next/link";
import { AdminFrame } from "../../../../components/admin-frame";
import { EconomyEditForm } from "../../../../components/economy-edit-form";
import { fetchAuthedApiResult } from "../../../../lib/server-api";
import { accessGate, Failure, Table } from "../../records";
import { coins, dateText, ledgerType } from "../../record-utils";
import s from "../../records.module.css";
export const dynamic="force-dynamic";
type Row={id:string;playerId:string;type:string;referenceType:string;amount:number;balanceBefore:number;balanceAfter:number;reservedBefore:number;reservedAfter:number;createdAt:string;note:string|null};
type Detail={player:{id:string;displayName:string};wallet:{id:string;playerId:string;balance:number;reserved:number;updatedAt:string};ledgerEntries:Row[]};
export default async function Wallet({params}:{params:Promise<{playerId:string}>}){
  const {playerId}=await params, id=encodeURIComponent(playerId), href="/economy/wallets/"+id, gate=await accessGate(href);
  if(gate) return gate;
  // The legacy wallet detail API creates a wallet on an empty player; never open it
  // unless the non-mutating player detail already confirms an existing wallet.
  const profile=await fetchAuthedApiResult<{id:string;wallet:{id:string}|null}|null>("/admin/players/"+id,null);
  if (!profile.ok || !profile.data || !profile.data.wallet?.id || profile.data.id!==playerId) {
    const absent=profile.status===404 || (profile.ok && !profile.data);
    return <AdminFrame active="economy" title="Кошелёк игрока" actions={<Link href="/economy">← К кошелькам</Link>}>
      {absent?<section className="ops-section">Игрок не найден.</section>:profile.ok && profile.data?.id===playerId && profile.data.wallet===null?<section className="ops-section">У игрока ещё нет кошелька. Новый кошелёк не создавался.</section>:<Failure retry={href} status={profile.status}/>}
    </AdminFrame>;
  }
  const knownWalletId=profile.data.wallet.id;
  const r=await fetchAuthedApiResult<Detail|null>("/admin/economy/wallets/"+id,null);
  if (!r.ok||!r.data) return <AdminFrame active="economy" title="Кошелёк игрока" actions={<Link href="/economy">← К кошелькам</Link>}>{r.status===404||r.ok?<section className="ops-section">Игрок не найден.</section>:<Failure retry={href} status={r.status}/>}</AdminFrame>;
  const {player,wallet,ledgerEntries}=r.data;
  if(!player?.id||player.id!==playerId||wallet?.playerId!==playerId||wallet.id!==knownWalletId||!Number.isSafeInteger(wallet.balance)||!Number.isSafeInteger(wallet.reserved)) return <AdminFrame active="economy" title="Не удалось подтвердить кошелёк" actions={<Link href="/economy">← К кошелькам</Link>}><Failure retry={href}/></AdminFrame>;
  const historyOK=Array.isArray(ledgerEntries)&&ledgerEntries.every(e=>e.playerId===playerId);
  return <AdminFrame active="economy" title={"Кошелёк: "+(player.displayName||"Без имени")} description={"ID игрока: "+player.id} actions={<><Link href="/economy">← К кошелькам</Link><Link href={"/players/"+id}>Профиль игрока</Link></>}>
   <section className="ops-section"><h2>Баланс</h2><div className="ops-metrics"><div className="ops-metric"><span>Доступно</span><strong>{coins(wallet.balance)}</strong></div><div className="ops-metric"><span>В резерве</span><strong>{coins(wallet.reserved)}</strong></div></div><p className="ops-note">Обновлён {dateText(wallet.updatedAt)} (Баку).</p></section>
   <section className="ops-section"><h2>История операций</h2>
    {!historyOK?<Failure retry={href}/>:!ledgerEntries.length?<p>Записей по этому кошельку пока нет.</p>:<><p className="ops-note">До 50 последних операций. Балансы указаны до и после операции. Время по Баку.</p><Table name="История кошелька" headers={["Время","Операция","Сумма","Доступно: до → после","Резерв: до → после"]}>
      {ledgerEntries.map(e=><tr key={e.id}><td>{dateText(e.createdAt)}</td><td>{e.referenceType==="admin_grant"?"Начисление администратором":e.referenceType==="admin_spend"?"Списание администратором":ledgerType[e.type]||e.type}<small>{e.note}</small></td><td className={s.numeric}>{e.amount>0?"+":""}{coins(e.amount)}</td><td>{coins(e.balanceBefore)} → {coins(e.balanceAfter)}</td><td>{coins(e.reservedBefore)} → {coins(e.reservedAfter)}</td></tr>)}</Table></>}
    </section>
    {historyOK&&<section className="ops-section"><details><summary><strong>Корректировка баланса</strong></summary><p className="ops-note">Только этот игрок. Резерв не затрагивается. Причина попадёт в журнал администратора.</p>
      <EconomyEditForm edit={{kind:"wallet",target:{id:wallet.id,playerId:player.id,name:player.displayName,balance:wallet.balance}}}/></details></section>}
  </AdminFrame>;
}
