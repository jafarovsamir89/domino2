const numberFmt = new Intl.NumberFormat("ru-RU");
export const coins = (n: number) => Number.isFinite(n) ? numberFmt.format(n) : "—";
export const percent = (bps: number) => coins(bps / 100) + " %";
const timeFmt = new Intl.DateTimeFormat("ru-RU", {timeZone: "Asia/Baku", dateStyle: "short", timeStyle: "medium"});
export function dateText(value: string) {
  const date = new Date(value);
  return !Number.isNaN(date.valueOf()) ? timeFmt.format(date) : "Дата неизвестна";
}
export function pick(value: unknown, max = 150) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
export function offsetOf(raw: unknown, size: number) {
  const value = typeof raw === "string" && /^\d{1,7}$/.test(raw) ? Number(raw) : 0;
  return Math.floor(value / size) * size;
}
export function urlWith(path: string, filters: Record<string, string>, offset = 0) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  if (offset > 0) query.set("offset", String(offset));
  return query.size ? path + "?" + query : path;
}
export function reasonFrom(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("reason" in payload)) return "";
  return pick(payload.reason, 256);
}
export const actionNames: Record<string, string> = {
  "player.ban":"Блокировка игрока", "player.ban.revoke":"Снятие блокировки",
  "report.reviewed":"Жалоба рассмотрена","report.resolved":"Жалоба закрыта","report.dismissed":"Жалоба отклонена",
  "economy.wallet.grant":"Начисление монет", "economy.wallet.spend":"Списание монет",
  "economy.config.update":"Изменение настроек экономики", "economy.stake.upsert":"Создание или обновление стола",
  "economy.stake.update":"Изменение условий стола", "economy.reserved_stakes.reconcile":"Сверка резервов"
};
export const stakeStatus: Record<string, string> = {reserved:"В резерве",settled:"Рассчитан",refunded:"Возвращён",canceled:"Отменён"};
export const ledgerType: Record<string, string> = {grant:"Начисление",spend:"Списание",reserve:"Резервирование",release:"Снятие резерва",consume:"Расход резерва",payout:"Выплата",refund:"Возврат",daily_bonus:"Ежедневный бонус",quest_reward:"Награда за задание",achievement_reward:"Награда за достижение",tournament_entry:"Вход в турнир",tournament_prize:"Приз турнира",admin_adjustment:"Ручная корректировка",shop_purchase:"Покупка",ad_reward:"Награда за рекламу",gift_send:"Отправка подарка",gift_exchange:"Обмен подарка"};

// Display only known audit fields; never dump an arbitrary server payload into the browser.
export function auditDetail(payload:unknown) {
  if (!payload || typeof payload!=="object") return [];
  const row=payload as Record<string,unknown>, result:string[]=[];
  const numeric:Record<string,string>={amount:"Сумма в монетах",stakeAmount:"Взнос",commissionBps:"Комиссия в б.п.",matchCommissionBps:"Комиссия матча в б.п.",sortOrder:"Порядок",refunded:"Возвратов"};
  for(const [k,label] of Object.entries(numeric))if(typeof row[k]==="number"&&Number.isFinite(row[k]))result.push(label+": "+coins(row[k]));
  if(typeof row.isActive==="boolean")result.push("Доступен игрокам: "+(row.isActive?"да":"нет"));
  if(typeof row.status==="string")result.push("Статус: "+pick(row.status,64));
  if(typeof row.playerId==="string")result.push("ID игрока: "+pick(row.playerId,128));
  return result;
}
