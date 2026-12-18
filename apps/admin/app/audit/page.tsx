import Link from "next/link";
import { AdminFrame } from "../../components/admin-frame";
import { fetchAuthedApiResult } from "../../lib/server-api";
import { accessGate, Failure, Pager, Table } from "../economy/records";
import { actionNames, auditDetail, dateText, offsetOf, pick, reasonFrom, urlWith } from "../economy/record-utils";
import s from "../economy/records.module.css";
export const dynamic="force-dynamic";
type Audit={items:{id:string;action:string;entityType:string;entityId:string;payloadJson:unknown;createdAt:string;adminUser:{name:string;id:string}|null}[];pagination:{hasMore:boolean}};
export default async function AuditPage({searchParams}:{searchParams:Promise<{action?:string;entityType?:string;offset?:string}>}){
 const p=await searchParams, size=50, offset=offsetOf(p.offset,size), action=pick(p.action), entityType=pick(p.entityType), filters={action,entityType}, href=urlWith("/audit",filters,offset);
 const gate=await accessGate(href); if(gate) return gate;
 const r=await fetchAuthedApiResult<Audit>("/admin/audit-logs?"+new URLSearchParams({...filters,limit:String(size),offset:String(offset)}));
 return <AdminFrame active="audit" title="Журнал действий" description="Кто, когда и что изменил в панели управления. Сначала новые записи.">
  <section className="ops-section"><h2>Найти действие</h2><form action="/audit" method="get" className={s.tools}>
   <label className={s.field}>Код действия<input name="action" type="search" placeholder="Например, economy.wallet" maxLength={150} defaultValue={action}/></label>
   <label className={s.field}>Тип объекта<input name="entityType" type="search" placeholder="Например, CoinWallet" maxLength={150} defaultValue={entityType}/></label>
   <button type="submit" className="ops-action">Найти</button>{(action||entityType)&&<Link href="/audit">Сбросить</Link>}
  </form></section>
  <section className="ops-section"><h2>Записи</h2>
    {!Array.isArray(r.data?.items)?<Failure retry={href} status={r.status}/>:<>
     {r.data.items.length?<><p className="ops-note">Время по Баку. Причина приводится, только если её сохранил сервер.</p><Table name="Действия администраторов" headers={["Время","Действие и причина","Объект","Администратор"]}>
       {r.data.items.map(e=><tr key={e.id}><td>{dateText(e.createdAt)}</td><td>{actionNames[e.action]||e.action}{actionNames[e.action]&&<small>{e.action}</small>}
       {auditDetail(e.payloadJson).length>0&&<details><summary>Подробности</summary><ul className={s.diff}>{auditDetail(e.payloadJson).map(x=><li key={x}>{x}</li>)}</ul></details>}
       {reasonFrom(e.payloadJson)&&<p className={s.compact}>Причина: {reasonFrom(e.payloadJson)}</p>}</td>
       <td>{e.entityType}<small>{e.entityId}</small></td><td>{e.adminUser?.name||"Имя не указано"}<small>{e.adminUser?.id}</small></td></tr>)}</Table></>:<p>{offset?"На этой странице записей нет.":action||entityType?"По этим фильтрам записей нет.":"Действий администраторов пока не зарегистрировано."}</p>}
     <Pager path="/audit" filters={filters} offset={offset} size={size} count={r.data.items.length} more={r.data.pagination?.hasMore===true}/>
    </>}
  </section>
 </AdminFrame>;
}
