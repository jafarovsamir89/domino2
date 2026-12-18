"use client";
import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { fetchApiResult } from "../lib/api";
import { checkPath, sameSnapshot, confirmed, makePreview, type Edit, type Preview } from "../app/economy/edits";
import s from "../app/economy/records.module.css";

export function EconomyEditForm({edit}: {edit: Edit}) {
  const [review,setReview]=useState<Preview|null>(null), [message,setMessage]=useState("");
  const [phase,setPhase]=useState<"editing"|"sending"|"done"|"unknown">("editing");
  const busy=useRef(false), token=useRef(""), router=useRouter(), id=useId();
  const wallet=edit.kind==="wallet", block=phase!=="editing";
  function preview(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy.current || block || review) return;
    try {const plan=makePreview(edit,new FormData(e.currentTarget)); token.current=wallet?crypto.randomUUID():""; setMessage("");setReview(plan);}
    catch(err){setMessage(err instanceof Error?err.message:"Проверьте поля.");}
  }
  async function save() {
    if (!review || busy.current || block) return;
    busy.current=true;setPhase("sending");setMessage("");
    try {
      const snapshot=await fetchApiResult<unknown>(checkPath(edit),{signal:AbortSignal.timeout(8000)});
      if(!snapshot.ok || !sameSnapshot(edit,snapshot.data)) {
        setReview(null);setPhase("done");setMessage("Сохранение не отправлено: исходные данные изменились или их не удалось проверить. Обновите данные.");return;
      }
      const response=await fetchApiResult<unknown>(review.endpoint,{method:review.method,json:{...review.body,...(wallet?{idempotencyKey:token.current}:{})},signal:AbortSignal.timeout(12000)});
      if (!response.ok && (response.status===400 || response.status===401 || response.status===403 || response.status===404)) {
        setMessage(response.status===401||response.status===403?"Сервер отказал в доступе.":"Сервер отклонил изменение. Сверьте данные перед новой попыткой.");
        setReview(null);setPhase("editing");return;
      }
      const ok=response.ok && confirmed(edit,review,response.data);
      if (ok){setMessage(ok);setPhase("done");router.refresh();} else {setPhase("unknown");}
    } catch {setPhase("unknown");} finally {busy.current=false;}
  }
  function field(name:string,label:string,value:string|number,opts:{number?:boolean;max?:number;length?:number}={}) {
    return <label className={s.field}>{label}<input name={name} type={opts.number?"number":"text"} defaultValue={value} required min={opts.number?0:undefined} max={opts.max} step={opts.number?1:undefined} maxLength={opts.length}/></label>;
  }
  return <form className={s.form} onSubmit={preview}>
    <fieldset disabled={!!review||block} hidden={!!review||block}><legend>{wallet?"Параметры операции":"Новые значения"}</legend>
      {edit.kind==="wallet"?<>
        <label className={s.field}>Операция<select name="operation" defaultValue="" required><option value="" disabled>Выберите действие</option><option value="grant">Начислить монеты</option><option value="spend">Списать монеты</option></select></label>
        <label className={s.field}>Сумма, монеты<input name="amount" type="number" step={1} min={1} max={1_000_000_000} required/></label>
        <label className={s.field}>Причина для журнала<input name="reason" maxLength={64} required/></label>
        <label className={s.field}>Комментарий (необязательно)<textarea name="note" maxLength={256} rows={2}/></label>
      </>:edit.kind==="config"?<>
        {field("matchCommissionBps","Комиссия матча, б.п. (100 = 1 %)",edit.target.matchCommissionBps,{number:true,max:10000})}
        <label className={s.field}>Ежедневные награды, по порядку через запятую<textarea name="dailyRewards" rows={2} defaultValue={edit.target.dailyRewards.join(", ")}/></label>
      </>:<>
        {field("title","Название стола",edit.target.title,{length:128})}
        {field("stakeAmount","Взнос в монетах",edit.target.stakeAmount,{number:true,max:2147483647})}
        {field("commissionBps","Комиссия, б.п. (100 = 1 %)",edit.target.commissionBps,{number:true,max:10000})}
        {field("sortOrder","Порядок в списке",edit.target.sortOrder,{number:true,max:2147483647})}
        <label><input name="isActive" type="checkbox" defaultChecked={edit.target.isActive}/> Доступен игрокам</label>
      </>}
    </fieldset>
    {!wallet&&!review&&!block&&<p className={s.compact}>Сервер запишет действие и его автора, но не сохраняет текст причины для этой настройки.</p>}
    {!review&&!block&&<div><button type="submit" className="ops-action ops-secondary">Проверить изменения</button></div>}
    {review&&<section className={s.notice} aria-labelledby={id}><strong id={id}>{phase==="done"?"Что было подтверждено":"Проверьте перед сохранением"}</strong>
      <p>{review.target}</p><ul className={s.diff}>{review.lines.map(line=><li key={line}>{line}</li>)}</ul>
      {phase==="editing"&&<div className="ops-actions"><button type="button" className="ops-action" onClick={save}>Подтвердить</button><button type="button" className="ops-action ops-secondary" onClick={()=>{setReview(null);setMessage("");}}>Вернуться к полям</button></div>}
    </section>}
    <div role="status" aria-live="polite">{phase==="sending"?"Сохранение…":phase==="unknown"?"Результат не подтверждён. Не повторяйте операцию: сначала обновите данные и сверьте журнал.":message}</div>
    {(phase==="unknown"||phase==="done")&&<div><button type="button" className="ops-action ops-secondary" onClick={()=>window.location.reload()}>Обновить данные</button></div>}
  </form>;
}
