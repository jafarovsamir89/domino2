import { AccessRequired } from "../../components/access-required";
import { AdminFrame } from "../../components/admin-frame";
import { ModerationDecision } from "../../components/moderation/decision";
import { Fact, Facts, filterSuffix, Message, Player, QueueCard, QueueDate, QueueFilter, QueueResult, readFilters,
  type PlayerRef, type QueueParams } from "../../components/moderation/queue";
import { getAdminSession, isAdminRole } from "../../lib/admin-session";
import { fetchAuthedApiResult } from "../../lib/server-api";

export const dynamic = "force-dynamic";
const choices = { open: "Открытые", resolved: "Решённые", rejected: "Отклонённые", all: "Все" } as const;
const labels: Record<string, string> = { open: "Открыта", resolved: "Решена", rejected: "Отклонена" };
type Report = {
  id: string; reason: string; status: string; createdAt: string; resolvedAt: string | null;
  reporter: PlayerRef; target: PlayerRef;
  match: { id: string; mode: string; roomId: string | null } | null;
};

export default async function ReportsPage({ searchParams }: { searchParams?: Promise<QueueParams> }) {
  const session = await getAdminSession();
  if (!session?.user || !isAdminRole(session.user.role)) {
    return <AccessRequired title="Доступ к жалобам" body="Войдите под учётной записью администратора." />;
  }
  const { status, query } = readFilters((await searchParams) ?? {}, choices, "open");
  const suffix = filterSuffix(status, query);
  const result = await fetchAuthedApiResult<{ items: Report[] }>(`/admin/reports${suffix}`);
  const rows = result.ok && Array.isArray(result.data?.items) ? result.data.items : null;

  return <AdminFrame active="reports" title="Жалобы" description="Кто пожаловался, на кого и по какой причине. Решение по жалобе не блокирует игрока.">
    <QueueFilter path="/reports" choices={choices} status={status} query={query} initial="open" hint="Причина, имя или почта игрока" />
    <QueueResult count={rows?.length ?? null} status={result.status} retryHref={`/reports${suffix}`}
      emptyTitle={!query && status === "open" ? "Открытых жалоб нет" : "Жалобы не найдены"}>
      {rows?.map((row) => <QueueCard key={row.id} anchor={`report-${row.id}`} title={<>Жалоба на <Player player={row.target} /></>}
        status={Object.hasOwn(labels, row.status) ? labels[row.status] : "Неизвестный статус"} pending={row.status === "open"} createdAt={row.createdAt}>
        <Message>{row.reason || "Причина не указана"}</Message>
        <Facts>
          <Fact name="От кого"><Player player={row.reporter} /></Fact>
          <Fact name="Партия">{row.match ? `${row.match.mode} · ${row.match.id}` : "Не привязана"}</Fact>
          {row.match?.roomId && <Fact name="Стол">{row.match.roomId}</Fact>}
          {row.resolvedAt && <Fact name="Рассмотрена"><QueueDate value={row.resolvedAt} /></Fact>}
        </Facts>
        {row.status === "open" && <ModerationDecision kind="reports" id={row.id} subject={`на игрока ${row.target.displayName}`} />}
      </QueueCard>)}
    </QueueResult>
  </AdminFrame>;
}
