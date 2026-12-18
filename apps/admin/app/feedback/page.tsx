import { AccessRequired } from "../../components/access-required";
import { AdminFrame } from "../../components/admin-frame";
import { ModerationDecision } from "../../components/moderation/decision";
import { Fact, Facts, filterSuffix, Message, Player, QueueCard, QueueDate, QueueFilter, QueueResult, readFilters,
  type PlayerRef, type QueueParams, type StaffRef } from "../../components/moderation/queue";
import { getAdminSession, isAdminRole } from "../../lib/admin-session";
import { fetchAuthedApiResult } from "../../lib/server-api";

export const dynamic = "force-dynamic";
const choices = { new: "Новые", resolved: "Решённые", rejected: "Отклонённые", all: "Все" } as const;
const labels: Record<string, string> = { new: "Новое", resolved: "Решено", rejected: "Отклонено" };
const categories: Record<string, string> = { bug: "Ошибка", suggestion: "Предложение", general: "Общий вопрос", other: "Другое" };
type Feedback = {
  id: string; message: string; category: string | null; status: string; createdAt: string; resolvedAt: string | null;
  player: PlayerRef | null; resolvedByUser: StaffRef; contactEmail: string | null; appVersion: string | null; locale: string | null;
};

export default async function FeedbackPage({ searchParams }: { searchParams?: Promise<QueueParams> }) {
  const session = await getAdminSession();
  if (!session?.user || !isAdminRole(session.user.role)) {
    return <AccessRequired title="Доступ к обращениям" body="Войдите под учётной записью администратора." />;
  }
  const { status, query } = readFilters((await searchParams) ?? {}, choices, "new");
  const suffix = filterSuffix(status, query);
  const result = await fetchAuthedApiResult<{ items: Feedback[] }>(`/admin/feedback${suffix}`);
  const rows = result.ok && Array.isArray(result.data?.items) ? result.data.items : null;

  return <AdminFrame active="feedback" title="Обращения" description="Ошибки, предложения и вопросы из игры.">
    <QueueFilter path="/feedback" choices={choices} status={status} query={query} initial="new" hint="Текст, игрок, категория или почта" />
    <QueueResult count={rows?.length ?? null} status={result.status} retryHref={`/feedback${suffix}`}
      emptyTitle={!query && status === "new" ? "Новых обращений нет" : "Обращения не найдены"}>
      {rows?.map((row) => <QueueCard key={row.id} anchor={`feedback-${row.id}`} title={row.category ? (Object.hasOwn(categories, row.category) ? categories[row.category] : row.category) : "Без категории"}
        status={Object.hasOwn(labels, row.status) ? labels[row.status] : "Неизвестный статус"} pending={row.status === "new"} createdAt={row.createdAt}>
        <Message>{row.message}</Message>
        <Facts>
          <Fact name="От кого">{row.player ? <Player player={row.player} /> : "Профиль не привязан"}</Fact>
          {row.resolvedAt && <Fact name="Рассмотрено"><QueueDate value={row.resolvedAt} /></Fact>}
          {row.resolvedByUser?.name && <Fact name="Модератор">{row.resolvedByUser.name}</Fact>}
        </Facts>
        {(row.appVersion || row.locale || row.contactEmail) && <details>
          <summary>Сведения об обращении</summary><Facts>
            {row.appVersion && <Fact name="Версия игры">{row.appVersion}</Fact>}
            {row.locale && <Fact name="Язык">{row.locale}</Fact>}
            {row.contactEmail && <Fact name="Для ответа">{row.contactEmail}</Fact>}
          </Facts></details>}
        {row.status === "new" && <ModerationDecision kind="feedback" id={row.id} subject={row.id} />}
      </QueueCard>)}
    </QueueResult>
  </AdminFrame>;
}
