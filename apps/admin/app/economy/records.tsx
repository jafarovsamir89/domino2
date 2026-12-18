import Link from "next/link";
import type { ReactNode } from "react";
import { AccessRequired } from "../../components/access-required";
import { getAdminSessionResult, isAdminRole } from "../../lib/admin-session";
import { urlWith } from "./record-utils";
import s from "./records.module.css";

export async function accessGate(retry: string) {
  const result = await getAdminSessionResult();
  if (!result.ok && result.status !== 401 && result.status !== 403) return <main className="ops-auth"><h1>Не удалось проверить доступ</h1><Failure retry={retry} /></main>;
  if (!result.ok || !isAdminRole(result.data?.user?.role)) return <AccessRequired title="Нужен доступ администратора" body="Войдите под учётной записью администратора игры." />;
  return null;
}
export function Failure({ retry, status }: {retry: string; status?: number}) {
  return <div className="ops-state" role="alert"><p>{status === 403 || status === 401 ? "Нет доступа к этим данным." : "Не удалось загрузить данные. Это не означает, что записей нет."}</p><a href={retry}>Повторить загрузку</a></div>;
}
export function Table({ name, headers, children }: { name: string; headers: string[]; children: ReactNode }) {
  return <div className={s.tableWrap} tabIndex={0} role="region" aria-label={name}><table className={s.table} aria-label={name}><thead><tr>{headers.map(h=><th scope="col" key={h}>{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
export function Pager({path, filters, offset, size, more, count}: {path:string;filters:Record<string,string>;offset:number;size:number;more:boolean;count:number}) {
  if (!offset && !more) return null;
  return <nav className={s.pager} aria-label="Страницы списка">
    {offset > 0 && <Link href={urlWith(path,filters,Math.max(0,offset-size))}>← Предыдущая</Link>}
    {count > 0 && <span>{offset+1}–{offset+count}</span>}
    {more && <Link href={urlWith(path,filters,offset+size)}>Следующая →</Link>}
  </nav>;
}
