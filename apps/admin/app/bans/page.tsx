import { AccessRequired } from "../../components/access-required";
import { AdminFrame } from "../../components/admin-frame";
import { ModerationDecision } from "../../components/moderation/decision";
import { Fact, Facts, filterSuffix, Message, Player, QueueCard, QueueDate, QueueFilter, QueueResult, readFilters,
  type PlayerRef, type QueueParams, type StaffRef } from "../../components/moderation/queue";
import { getAdminSession, isAdminRole } from "../../lib/admin-session";
import { fetchAuthedApiResult } from "../../lib/server-api";

export const dynamic = "force-dynamic";
const choices = { active: "Действующие", expired: "Истёкшие", revoked: "Снятые", all: "Все" } as const;
const labels = { active: "Действует", revoked: "Снята", expired: "Срок истёк", unknown: "Статус не определён" };
type Ban = {
  id: string; reason: string; createdAt: string; revokedAt: string | null; expiresAt: string | null;
  player: PlayerRef; createdByUser?: StaffRef; revokedByUser?: StaffRef;
};

function state(ban: Ban, now: number): keyof typeof labels {
  if (ban.revokedAt) return "revoked";
  if (ban.expiresAt === null) return "active";
  const end = Date.parse(ban.expiresAt);
  if (!Number.isFinite(end)) return "unknown";
  return end <= now ? "expired" : "active";
}

export default async function BansPage({ searchParams }: { searchParams?: Promise<QueueParams> }) {
  const session = await getAdminSession();
  if (!session?.user || !isAdminRole(session.user.role)) {
    return <AccessRequired title="Доступ к блокировкам" body="Войдите под учётной записью администратора." />;
  }
  const { status } = readFilters((await searchParams) ?? {}, choices, "active");
  const suffix = filterSuffix(status);
  const result = await fetchAuthedApiResult<{ items: Ban[] }>(`/admin/bans${suffix}`);
  const now = Date.now();
  const rows = result.ok && Array.isArray(result.data?.items)
    ? result.data.items.map((ban) => ({ ban, current: state(ban, now) })).filter(({ current }) => status === "all" || current === status)
    : null;

  return <AdminFrame active="bans" title="Блокировки" description="Причины блокировок, сроки действия и история снятия.">
    <QueueFilter path="/bans" choices={choices} status={status} initial="active" />
    <QueueResult count={rows?.length ?? null} status={result.status} retryHref={`/bans${suffix}`}
      emptyTitle={status === "active" ? "Действующих блокировок нет" : "Блокировки не найдены"}>
      {rows?.map(({ ban, current }) => <QueueCard key={ban.id} anchor={`ban-${ban.id}`} title={<Player player={ban.player} />}
        status={labels[current]} pending={current === "active"} createdAt={ban.createdAt}>
        <Message>{ban.reason || "Причина не указана"}</Message>
        <Facts>
          <Fact name="Окончание">{ban.expiresAt ? <QueueDate value={ban.expiresAt} /> : "Без срока"}</Fact>
          {ban.createdByUser?.name && <Fact name="Кто заблокировал">{ban.createdByUser.name}</Fact>}
          {ban.revokedAt && <Fact name="Снята"><QueueDate value={ban.revokedAt} /></Fact>}
          {ban.revokedByUser?.name && <Fact name="Кто снял">{ban.revokedByUser.name}</Fact>}
        </Facts>
        {current === "active" && <ModerationDecision kind="bans" id={ban.id} subject={ban.player.displayName || ban.player.id} expiresAt={ban.expiresAt} />}
      </QueueCard>)}
    </QueueResult>
  </AdminFrame>;
}
