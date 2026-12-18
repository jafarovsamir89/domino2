import Link from "next/link";
import { AdminFrame } from "../../components/admin-frame";
import { AccessRequired } from "../../components/access-required";
import { RefreshOverview } from "../../components/refresh-overview";
import { SessionControl } from "../../components/session-control";
import { getAdminSession, isAdminRole } from "../../lib/admin-session";
import { fetchApiResult } from "../../lib/api";
import { fetchGameServerApi } from "../../lib/game-server";
import { fetchAuthedApiResult } from "../../lib/server-api";

type Overview = { metrics?: { players?: number; reportsOpen?: number; bansActive?: number } };
type Presence = {
  counts?: { connected?: number; rooms?: number };
  players?: { sessionId: string; displayName?: string; isPlaying?: boolean; roomCode?: string | null }[];
  rooms?: { roomId: string; roomCode?: string | null; gameActive: boolean; connectedPlayers?: number }[];
};
const counter = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value.toLocaleString("ru-RU") : "Нет данных";

export default async function DashboardPage() {
  const session = await getAdminSession();
  if (!session?.user || !isAdminRole(session.user.role)) return <AccessRequired title="" body="" />;
  const [overview, game, platform] = await Promise.all([
    fetchAuthedApiResult<Overview>("/admin/overview"),
    fetchGameServerApi<Presence>("/api/realtime/summary", {signal: AbortSignal.timeout(6000)}),
    fetchApiResult<Presence>("/realtime/summary", {signal: AbortSignal.timeout(6000)})
  ]);
  const metrics = overview.data?.metrics;
  const fetchedAt = new Intl.DateTimeFormat("ru-RU", {hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Baku"}).format(new Date());
  return <AdminFrame active="dashboard" title="Обзор" description="Очередь модерации и состояние игровых столов."
    actions={<><RefreshOverview /><span className="ops-note">Последний запрос: {fetchedAt} (Баку)</span></>}>
    <section aria-label="Показатели">
      {!metrics && <div className="ops-state" role="status">
        <strong>{overview.status === 403 ? "Нет доступа к сводке" : "Сводка недоступна"}</strong>
        <p>Число игроков, жалоб и блокировок не подтверждено. Разделы можно открыть отдельно.</p>
      </div>}
      <div className="ops-metrics">
        <Link className="ops-metric" href="/reports?status=open"><span>Открытые жалобы</span><strong>{counter(metrics?.reportsOpen)}</strong></Link>
        <Link className="ops-metric" href="/bans?status=active"><span>Действующие блокировки</span><strong>{counter(metrics?.bansActive)}</strong></Link>
        <Link className="ops-metric" href="/players"><span>Профили игроков</span><strong>{counter(metrics?.players)}</strong></Link>
      </div>
    </section>
    <section className="ops-section"><h2>Столы и подключения</h2>
      <p className="ops-note">Два источника показаны отдельно: одно подключение может попасть в оба отчёта. Это не число уникальных игроков.</p>
      <Feed title="Игровой сервер" feed={game} />
      <Feed title="Сессии платформы" feed={platform.data} />
    </section>
    <section className="ops-section"><h2>Учётная запись</h2><div className="ops-row">
      <div><strong>{session.user.name || session.user.email}</strong><br/><small>{session.user.role === "superadmin" ? "Суперадминистратор" : "Администратор"}</small></div>
      <SessionControl />
    </div></section>
  </AdminFrame>;
}

function Feed({title, feed}: {title: string; feed: Presence | null}) {
  return <div className="ops-feed">
    <div className="ops-row"><strong>{title}</strong>{feed?.counts ? <span>Подключения: {counter(feed.counts.connected)} · Столы: {counter(feed.counts.rooms)}</span> : <span className="ops-note">Источник недоступен</span>}</div>
    {feed?.rooms?.length ? <details><summary>Список столов ({feed.rooms.length})</summary><ul>
      {feed.rooms.map(room => <li key={room.roomId}>{room.roomCode || room.roomId} · {room.gameActive ? "Идёт партия" : "Лобби"} · Подключения: {counter(room.connectedPlayers)}</li>)}
    </ul></details> : null}
    {feed?.players?.length ? <details><summary>Сессии игроков ({feed.players.length})</summary><ul>
      {feed.players.slice(0, 20).map(player => <li key={player.sessionId}>{player.displayName || "Без имени"} · {player.isPlaying ? "В партии" : "Подключён"}{player.roomCode ? " · " + player.roomCode : ""}</li>)}
    </ul>{feed.players.length > 20 && <p className="ops-note">Первые 20 сессий из отчёта.</p>}</details> : null}
  </div>;
}
