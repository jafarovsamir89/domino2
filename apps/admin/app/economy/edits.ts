export type Config = {id:string; matchCommissionBps:number; dailyRewards:number[]};
export type Stake = {id:string; key:string; title:string; stakeAmount:number; commissionBps:number; isFree:boolean; isActive:boolean; sortOrder:number};
export type Edit = {kind:"config"; target:Config} | {kind:"stake"; target:Stake} | {kind:"wallet"; target:{id:string; playerId:string; name:string; balance:number}};
type Values = Record<string,string|number|boolean|number[]>;
export type Preview = {endpoint:string; method:"PATCH"|"POST"; body:Values; target:string; lines:string[]};
const num = (v:number) => v.toLocaleString("ru-RU");
function integer(raw: string, label:string, min:number, max:number) {
  if (!/^\d+$/.test(raw.trim())) throw new Error(label + ": введите целое число.");
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(label + ": допустимо от " + num(min) + " до " + num(max) + ".");
  return n;
}
export function makePreview(edit: Edit, form: FormData): Preview {
  const get = (key:string) => String(form.get(key) ?? "").trim();
  if (!edit.target.id) throw new Error("Не удалось определить объект.");
  if (edit.kind === "wallet") {
    const { id, playerId, name, balance } = edit.target;
    if (!id || !playerId || !Number.isSafeInteger(balance)) throw new Error("Нет подтверждённого кошелька.");
    const op=get("operation"), amount=integer(get("amount"),"Сумма",1,1_000_000_000), reason=get("reason"), note=get("note");
    if (op !== "grant" && op !== "spend") throw new Error("Выберите операцию.");
    if (!reason || reason.length > 64 || note.length > 256) throw new Error("Укажите причину до 64 символов; комментарий до 256 символов.");
    if (op === "spend" && amount > balance) throw new Error("Для списания не хватает доступных монет.");
    const predicted=balance+(op==="grant"?amount:-amount);
    if (predicted > 2_147_483_647) throw new Error("Итог превышает допустимый баланс.");
    return {endpoint:"/admin/economy/wallets/"+encodeURIComponent(playerId)+"/"+op, method:"POST",body:{amount,reason,...(note?{note}:{})},
      target:name+" · "+playerId,lines:[(op==="grant"?"Начислить: ":"Списать: ")+num(amount)+" монет","Доступно: "+num(balance)+" → "+num(predicted)+" (если баланс не изменился)","Причина: "+reason,...(note?["Комментарий: "+note]:[])]};
  }
  const changes:Values={}, lines:string[]=[];
  function compare(key:string,label:string,before:string|number|number[]|boolean,after:string|number|number[]|boolean) {
    if (JSON.stringify(before)===JSON.stringify(after)) return;
    changes[key]=after;
    const print=(value:typeof before)=>Array.isArray(value)?value.join(", "):typeof value==="boolean"?(value?"да":"нет"):String(value);
    lines.push(label+": "+print(before)+" → "+print(after));
  }
  if (edit.kind==="config") {
    const bps=integer(get("matchCommissionBps"),"Комиссия",0,10_000);
    const rewards=get("dailyRewards"), schedule=rewards?rewards.split(/[,;\n]/).map(x=>integer(x,"Награда",0,2_147_483_647)):[];
    compare("matchCommissionBps","Комиссия, б.п.",edit.target.matchCommissionBps,bps);
    compare("dailyRewards","Награды по дням",edit.target.dailyRewards,schedule);
    if (!lines.length) throw new Error("Значения не изменились.");
    if (!schedule.length && edit.target.dailyRewards.length) throw new Error("Нельзя случайно очистить расписание. Укажите награду для каждого дня.");
    return {endpoint:"/admin/economy/config",method:"PATCH",body:changes,target:"Настройки экономики · "+edit.target.id,lines};
  }
  const original=edit.target, title=get("title");
  if (!original.key || !title || title.length>128) throw new Error("Название должно содержать от 1 до 128 символов.");
  const next={key:original.key,title,stakeAmount:integer(get("stakeAmount"),"Взнос",0,2_147_483_647),commissionBps:integer(get("commissionBps"),"Комиссия",0,10_000),sortOrder:integer(get("sortOrder"),"Порядок",0,2_147_483_647),isActive:form.get("isActive")==="on",isFree:original.isFree};
  compare("title","Название",original.title,next.title);
  compare("stakeAmount","Взнос",original.stakeAmount,next.stakeAmount);
  compare("commissionBps","Комиссия, б.п.",original.commissionBps,next.commissionBps);
  compare("sortOrder","Порядок",original.sortOrder,next.sortOrder);
  compare("isActive","Доступен игрокам",original.isActive,next.isActive);
  if (!lines.length) throw new Error("Значения не изменились.");
  // This API implements PATCH as replacement. Keep immutable key and free-table flag.
  return {endpoint:"/admin/economy/stakes/"+encodeURIComponent(original.id),method:"PATCH",body:next,target:original.title+" · "+original.key+" · "+original.id,lines};
}
export function confirmed(edit: Edit, plan: Preview, value: unknown) {
  if (!value || typeof value!=="object") return null;
  const row=value as Record<string,unknown>;
  if (edit.kind==="wallet") {
    const w=row.wallet as Record<string,unknown>|undefined;
    return w?.id===edit.target.id && w.playerId===edit.target.playerId && row.amount===plan.body.amount &&
      typeof w.balance==="number" && Number.isSafeInteger(w.balance) ? "Операция выполнена. Доступный баланс: "+num(w.balance)+" монет." : null;
  }
  if (row.id!==edit.target.id || Object.entries(plan.body).some(([key,v])=>JSON.stringify(row[key])!==JSON.stringify(v))) return null;
  return "Сервер подтвердил изменения.";
}
// No save is sent if the current server record no longer matches the one reviewed.
// Existing write APIs do not support compare-and-swap; the preview is not a lock.
export const checkPath=(edit:Edit)=>edit.kind==="wallet"?"/admin/economy/wallets/"+encodeURIComponent(edit.target.playerId):edit.kind==="config"?"/admin/economy/overview":"/admin/economy/stakes";
export function sameSnapshot(edit:Edit,data:unknown){
  if(!data||typeof data!=="object") return false;
  type Snapshot = {player?:{id?:unknown};wallet?:{id?:unknown;playerId?:unknown;balance?:unknown};config?:Record<string,unknown>;stakes?:Record<string,unknown>[]};
  const read=data as Snapshot;
  if(edit.kind==="wallet")return read.player?.id===edit.target.playerId&&read.wallet?.id===edit.target.id&&read.wallet?.playerId===edit.target.playerId&&read.wallet?.balance===edit.target.balance;
  const row=edit.kind==="config"?read.config:Array.isArray(read.stakes)?read.stakes.find(item=>item?.id===edit.target.id):null;
  return !!row && Object.entries(edit.target).every(([k,v])=>JSON.stringify(v)===JSON.stringify(row[k]));
}
