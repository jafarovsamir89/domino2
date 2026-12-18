import Link from "next/link";
import { AccessRequired } from "../../components/access-required";
import { AdminFrame } from "../../components/admin-frame";
import { directoryHref, failureHint, filters, scopes, sorts, type Directory, type QueryParams } from "../../components/player-directory/model";
import s from "../../components/player-directory/players.module.css";
import { getAdminSession, isAdminRole } from "../../lib/admin-session";
import { fetchAuthedApiResult } from "../../lib/server-api";

export const dynamic = "force-dynamic";

export default async function PlayersPage({ searchParams }: { searchParams?: Promise<QueryParams> }) {
  const session = await getAdminSession();
  if (!session?.user || !isAdminRole(session.user.role)) {
    return <AccessRequired title="Нужен доступ администратора" body="Войдите с правами администратора, чтобы открыть список игроков." />;
  }
  const state = filters(await searchParams);
  const result = await fetchAuthedApiResult<Directory>(directoryHref(state, "/admin/players"));
  const data = result.ok && Array.isArray(result.data?.items) && result.data?.pagination ? result.data : null;
  const previous = data && directoryHref({ ...state, offset: Math.max(0, data.pagination.offset - data.pagination.limit) });
  const next = data && directoryHref({ ...state, offset: data.pagination.offset + data.pagination.limit });
  const filtered = Boolean(state.query || state.scope !== "all" || state.sort !== "updated" || state.offset);

  return <AdminFrame active="players" title="Игроки" description="Найдите профиль, чтобы проверить историю матчей, жалобу или баланс.">
    <div className={s.flow}>
      <section className={s.panel} aria-label="Поиск и фильтры">
        <form className={s.toolbar} action="/players" method="get" role="search">
          <label className={s.field}>Имя, email или точный ID<input type="search" name="query" defaultValue={state.query} /></label>
          <label className={s.field}>Профили<select name="scope" defaultValue={state.scope}>{Object.entries(scopes).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className={s.field}>Порядок<select name="sort" defaultValue={state.sort}>{Object.entries(sorts).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <button className={s.primary}>Найти</button>
          {filtered && <Link className={s.link} href="/players">Сбросить</Link>}
        </form>
      </section>
      <section className={s.panel} aria-label="Результаты поиска">
        {!data ? <><p role="alert">{result.ok ? "Сервис игроков вернул неполный список. Повторите загрузку." : failureHint(result.status)}</p>
          <a className={s.link} href={result.status === 401 ? "/login" : directoryHref(state)}>{result.status === 401 ? "Войти" : "Обновить список"}</a></>
        : data?.items.length ? <div className={s.tableWrap}><table className={s.table}>
          <thead><tr><th scope="col">Игрок</th><th scope="col">Рейтинг</th><th scope="col">Матчи</th><th scope="col">Монеты</th><th scope="col">Модерация</th></tr></thead>
          <tbody>{data.items.map(p => <tr key={p.id}>
            <td><Link className={s.link} href={directoryHref(state, "/players/" + encodeURIComponent(p.id))}>{p.displayName}</Link>
              <small>{p.user?.email || (p.isGuest ? "Гостевой профиль" : p.userId ? "Связанная учётная запись" : "Без учётной записи")}</small>
              <small>ID: {p.id}</small></td>
            <td data-label="Рейтинг">{p.stats?.rating ?? "Нет данных"}</td>
            <td data-label="Матчи">{p.stats?.matchesPlayed ?? "Нет данных"}</td>
            <td data-label="Монеты">{p.wallet?.balance ?? "Нет кошелька"}</td>
            <td data-label="Модерация">{p.activeBans > 0 && <span className={s.warn}>Есть запись о блокировке</span>}
              {p.openReports > 0 && <span className={s.warn}>Открытая жалоба</span>}
              {!p.activeBans && !p.openReports && "Нет отметок"}</td>
          </tr>)}</tbody>
        </table></div> : <p>{state.offset ? "На этой странице больше нет игроков." : state.query || state.scope !== "all" ? "По этим условиям игроки не найдены." : "Пока нет игроков."}</p>}
        {data && (data.items.length > 0 || state.offset > 0) && <nav aria-label="Страницы игроков" className={s.pager}>
          {previous && data.pagination.offset > 0 && <Link className={s.link} href={previous}>Назад</Link>}
          {data.items.length > 0 && <span className={s.muted}>Строки {data.pagination.offset + 1}–{data.pagination.offset + data.items.length}</span>}
          {next && data.pagination.hasMore && <Link className={s.link} href={next}>Далее</Link>}
        </nav>}
      </section>
    </div>
  </AdminFrame>;
}
