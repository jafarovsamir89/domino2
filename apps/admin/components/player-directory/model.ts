export type QueryParams = Record<string, string | string[] | undefined>;
export const scopes = { all: "Все профили", linked: "С учётной записью", guests: "Гости", flagged: "С отметками" } as const;
export const sorts = { updated: "По обновлению", rating: "По рейтингу", matches: "По числу матчей", flags: "Сначала с отметками" } as const;

function single(value: string | string[] | undefined) {
  return typeof value === "string" ? value.trim() : "";
}
function choice<T extends Record<string, string>>(value: string, choices: T, fallback: keyof T): keyof T {
  return Object.hasOwn(choices, value) ? value : fallback;
}

export function filters(params: QueryParams = {}) {
  const offset = Number(single(params.offset));
  return {
    query: single(params.query),
    scope: choice(single(params.scope), scopes, "all"),
    sort: choice(single(params.sort), sorts, "updated"),
    offset: Number.isSafeInteger(offset) && offset > 0 ? offset : 0
  };
}

export function directoryHref(state: ReturnType<typeof filters>, path = "/players") {
  const params = new URLSearchParams();
  if (state.query) params.set("query", state.query);
  if (state.scope !== "all") params.set("scope", state.scope);
  if (state.sort !== "updated") params.set("sort", state.sort);
  if (state.offset) params.set("offset", String(state.offset));
  return path + (params.size ? "?" + params : "");
}

export interface Profile {
  id: string;
  userId: string | null;
  displayName: string;
  isGuest: boolean;
  createdAt: string;
  updatedAt: string;
  user: { id: string; email: string; role: string; emailVerified: boolean } | null;
  stats: { rating: number; points: number; wins: number; losses: number; draws: number;
    matchesPlayed: number; currentStreak: number; bestStreak: number } | null;
  wallet: { balance: number; reserved: number; lifetimeEarned: number; lifetimeSpent: number; updatedAt: string } | null;
}
export interface Directory {
  items: Array<Profile & {activeBans: number; openReports: number}>;
  pagination: { limit: number; offset: number; hasMore: boolean };
}
export interface Detail extends Profile {
  language: string | null;
  bans: Array<{ id: string; reason: string; expiresAt: string | null; createdAt: string; revokedAt: string | null }>;
  reportsIn: Array<{ id: string; reason: string; status: string; createdAt: string }>;
  recentMatches: Array<{
    id: string; result: string | null; points: number; ratingDelta: number | null;
    match: { id: string; mode: string; createdAt: string; roomId: string | null };
  }>;
}

const formatter = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Baku", dateStyle: "short", timeStyle: "short" });
export function stamp(value: string) {
  const t = Date.parse(value);
  return Number.isFinite(t) ? formatter.format(t) : "Дата не указана";
}
export function banStatus(ban: Detail["bans"][number], now: number) {
  if (ban.revokedAt) return "Отозвана";
  if (ban.expiresAt === null) return "Действует";
  const until = Date.parse(ban.expiresAt);
  if (!Number.isFinite(until)) return "Срок неизвестен";
  return until <= now ? "Истекла" : "Действует";
}

export function failureHint(status: number) {
  return status === 401 ? "Сессия закончилась. Войдите снова." : status === 403 ? "У этой учётной записи нет доступа."
    : "Сервис игроков не ответил. Повторите загрузку.";
}
