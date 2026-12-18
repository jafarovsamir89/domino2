import Link from "next/link";
import type { ReactNode } from "react";

import s from "./queue.module.css";

export type QueueParams = { status?: string | string[]; query?: string | string[] };
type Filters = Readonly<Record<string, string>>;
export type PlayerRef = { id: string; displayName: string };
export type StaffRef = { name?: string | null } | null;

export function readFilters(params: QueueParams, choices: Filters, initial: string) {
  const status = typeof params.status === "string" && Object.hasOwn(choices, params.status)
    ? params.status : initial;
  const query = typeof params.query === "string" ? params.query.trim() : "";
  return { status, query };
}

export function QueueFilter({ path, choices, status, query, hint, initial }: {
  path: string; choices: Filters; status: string; query?: string; hint?: string; initial: string;
}) {
  return <form className={s.filters} method="get" action={path} role="search" aria-label="Фильтры списка">
    <label>Статус<select name="status" defaultValue={status}>
      {Object.entries(choices).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select></label>
    {hint && <label className={s.search}>Поиск<input type="search" name="query" defaultValue={query} placeholder={hint} /></label>}
    <button className={s.button} type="submit">Показать</button>
    {(query || status !== initial) ? <Link href={path}>Сбросить</Link> : null}
  </form>;
}

export function QueueDate({ value }: { value: string }) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return <>Дата неизвестна</>;
  return <time dateTime={date.toISOString()}>{new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Baku"
  }).format(date)}</time>;
}

export function Player({ player }: { player: PlayerRef }) {
  return <Link href={`/players/${encodeURIComponent(player.id)}`}>{player.displayName || player.id}</Link>;
}

export function Facts({ children }: { children: ReactNode }) { return <dl className={s.facts}>{children}</dl>; }
export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return <div><dt>{name}</dt><dd>{children}</dd></div>;
}
export function QueueCard({ anchor, title, status, pending, createdAt, children }: {
  anchor: string; title: ReactNode; status: string; pending?: boolean; createdAt: string; children: ReactNode;
}) {
  return <article className={s.card} id={anchor}>
    <header className={s.header}>
      <h2>{title}</h2>
      <div className={s.meta}><span className={pending ? s.pending : s.badge}>{status}</span>
        <QueueDate value={createdAt} /></div>
    </header>
    {children}
  </article>;
}
export function Message({ children }: { children: ReactNode }) { return <p className={s.message}>{children}</p>; }

export function QueueLoading({ label }: { label: string }) {
  return <div className={s.state} role="status" aria-live="polite">Загружается список: {label}…</div>;
}

export function QueueResult({ count, emptyTitle, status, retryHref, children }: {
  count: number | null; emptyTitle: string; status: number; retryHref: string; children?: ReactNode;
}) {
  if (count === null) {
    const denied = status === 401 || status === 403;
    return <section className={s.state} role="alert">
      <h2>{denied ? "Нет доступа к списку" : "Не удалось загрузить список"}</h2>
      <p>{denied ? "Войдите под учётной записью администратора." : "Данные не получены. Фильтры сохранены."}</p>
      {denied ? <Link href="/login">Ко входу</Link> : <a href={retryHref}>Загрузить ещё раз</a>}
    </section>;
  }
  if (!count) return <section className={s.state} role="status"><h2>{emptyTitle}</h2>
    <p>Для выбранных условий нет записей.</p></section>;
  return <section aria-label="Результаты">
    <p className={s.caption}>Записей: {count} · Сначала новые · Время Баку</p>
    <div className={s.list}>{children}</div>
  </section>;
}

export function filterSuffix(status: string, query = "") {
  const params = new URLSearchParams({ status });
  if (query) params.set("query", query);
  return `?${params}`;
}
