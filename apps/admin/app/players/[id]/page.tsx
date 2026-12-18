import type { ReactNode } from "react";
import Link from "next/link";
import { AccessRequired } from "../../../components/access-required";
import { AdminFrame } from "../../../components/admin-frame";
import { BanReview } from "../../../components/player-directory/ban-review";
import { banStatus, directoryHref, failureHint, filters, stamp, type Detail, type QueryParams } from "../../../components/player-directory/model";
import s from "../../../components/player-directory/players.module.css";
import { getAdminSession, isAdminRole } from "../../../lib/admin-session";
import { fetchAuthedApiResult } from "../../../lib/server-api";

export const dynamic = "force-dynamic";

export default async function PlayerDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<QueryParams> }) {
  const session = await getAdminSession();
  if (!session?.user || !isAdminRole(session.user.role)) {
    return <AccessRequired title="Нужен доступ администратора" body="Войдите с правами администратора, чтобы открыть карточку игрока." />;
  }
  const { id } = await params;
  const state = filters(await searchParams);
  const back = <Link href={directoryHref(state)} className={s.link}>К списку игроков</Link>;
  const result = await fetchAuthedApiResult<Detail | null>("/admin/players/" + encodeURIComponent(id), null);
  const candidate = result.data;
  const player = candidate?.id === id && Array.isArray(candidate.bans) && Array.isArray(candidate.reportsIn) && Array.isArray(candidate.recentMatches) ? candidate : null;
  if (!player) {
    const missing = (result.ok && candidate === null) || result.status === 404;
    return <AdminFrame active="players" title={missing ? "Игрок не найден" : "Не удалось открыть профиль"} actions={back}>
      <div className={s.panel}>
        <p>{missing ? "Проверьте ID или вернитесь к результатам поиска." : result.ok ? "Сервис вернул неполную карточку. Действия недоступны." : failureHint(result.status)}</p>
        {!missing && <a className={s.link} href={result.status === 401 ? "/login" : directoryHref(state, "/players/" + encodeURIComponent(id))}>{result.status === 401 ? "Войти" : "Обновить карточку"}</a>}
      </div>
    </AdminFrame>;
  }
  const now = Date.now();
  const active = player.bans.filter(b => banStatus(b, now) === "Действует").length;
  const open = player.reportsIn.filter(r => r.status === "open").length;
  return <AdminFrame active="players" title={player.displayName} description={"ID игрока: " + player.id} actions={back}>
    <div className={s.flow}>
      <div className={s.grid}>
        <Panel title="Учётная запись"><dl className={s.rows}>
          <Row name="Профиль" value={player.isGuest ? "Гостевой" : player.userId ? "Связанный" : "Без учётной записи"} />
          {player.userId && <Row name="ID учётной записи" value={player.userId} />}
          {player.user && <><Row name="Email" value={player.user.email} /><Row name="Почта подтверждена" value={player.user.emailVerified ? "Да" : "Нет"} /><Row name="Роль" value={localize(player.user.role)} /></>}
          <Row name="Язык" value={player.language ?? "Не указан"} /><Row name="Создан · Баку" value={stamp(player.createdAt)}/><Row name="Обновлён · Баку" value={stamp(player.updatedAt)}/>
        </dl></Panel>
        <Panel title="Игра">{player.stats ? <dl className={s.rows}>
          <Row name="Рейтинг" value={player.stats.rating}/><Row name="Матчи" value={player.stats.matchesPlayed}/>
          <Row name="Победы / ничьи / поражения" value={[player.stats.wins, player.stats.draws, player.stats.losses].join(" / ")}/>
          <Row name="Очки" value={player.stats.points}/><Row name="Серия / лучшая" value={player.stats.currentStreak + " / " + player.stats.bestStreak}/>
        </dl> : <p>Игровой статистики пока нет.</p>}</Panel>
        <Panel title="Кошелёк">{player.wallet ? <><dl className={s.rows}>
          <Row name="Баланс" value={player.wallet.balance}/><Row name="В резерве" value={player.wallet.reserved}/>
          <Row name="Заработано" value={player.wallet.lifetimeEarned}/><Row name="Потрачено" value={player.wallet.lifetimeSpent}/>
        </dl><p><Link className={s.link} href={"/economy/wallets/" + encodeURIComponent(player.id)}>История и корректировка кошелька</Link></p></> : <p>Кошелёк не создан.</p>}</Panel>
      </div>
      <Panel title="Блокировки">
        <p>{active ? "Действующих блокировок: " + active : "Действующих блокировок нет."}</p>
        {player.bans.length > 0 && <ul className={s.records}>{player.bans.map(b => <li key={b.id}>
          <strong>{banStatus(b, now)}</strong> · {b.reason}
          <div className={s.muted}>{stamp(b.createdAt)} · {b.expiresAt ? "До " + stamp(b.expiresAt) : "Бессрочно"}{b.revokedAt && " · Отозвана " + stamp(b.revokedAt)} (Баку)</div>
          <Link className={s.link} href={"/bans?status=all#ban-" + encodeURIComponent(b.id)}>Карточка блокировки</Link>
        </li>)}</ul>}
        {!active && <BanReview key={player.id} id={player.id} name={player.displayName}/>}
      </Panel>
      <Panel title="Жалобы на игрока">
        {player.reportsIn.length ? <><p>Открыто: {open} из {player.reportsIn.length}</p>
          <ul className={s.records}>{player.reportsIn.map(r => <li key={r.id}><strong>{localize(r.status)}</strong> · {r.reason}
            <div className={s.muted}>{stamp(r.createdAt)} (Баку) · <Link className={s.link} href={"/reports?status=all#report-" + encodeURIComponent(r.id)}>Открыть жалобу</Link></div></li>)}</ul>
        </> : <p>Жалоб не зарегистрировано.</p>}
      </Panel>
      <Panel title="Последние матчи">
        {player.recentMatches.length ? <><p className={s.muted}>До 20 последних записей. Время указано по Баку.</p>
          <ul className={s.records}>{player.recentMatches.map(m => <li key={m.id}><strong>{m.result ? localize(m.result) : "Результат не указан"}</strong> · {localize(m.match.mode)}
            <div>{m.points} очк. · Изменение рейтинга: {m.ratingDelta === null ? "нет данных" : (m.ratingDelta > 0 ? "+" : "") + m.ratingDelta}</div>
            <div className={s.muted}>{stamp(m.match.createdAt)} · Матч: {m.match.id}{m.match.roomId && " · Стол: " + m.match.roomId}</div></li>)}</ul>
        </> : <p>Матчи ещё не зарегистрированы.</p>}
      </Panel>
    </div>
  </AdminFrame>;
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className={s.panel}><h2>{title}</h2>{children}</section>;
}
function Row({ name, value }: { name: string; value: string | number }) {
  return <div><dt>{name}</dt><dd>{value}</dd></div>;
}
function localize(key: string) {
  const labels: Record<string,string> = {open:"Открыта", resolved:"Решена", rejected:"Отклонена", win:"Победа", loss:"Поражение", draw:"Ничья", ffa:"Каждый за себя", team:"Командный", player:"Игрок", admin:"Администратор", superadmin:"Суперадминистратор"};
  return Object.hasOwn(labels, key) ? labels[key] : key;
}
