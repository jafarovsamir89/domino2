import Link from "next/link";
import { getAdminSessionResult, isAdminRole } from "../lib/admin-session";

export async function AccessRequired(_props: { title: string; body: string }) {
  const result = await getAdminSessionResult();
  const denied = result.status === 403 || !!(result.data?.user && !isAdminRole(result.data.user.role));
  const offline = !result.ok && result.status !== 401 && !denied;
  return <main className="ops-auth">
    <span className="ops-kicker">Domino · Администрирование</span>
    <h1>{denied ? "Доступ ограничен" : offline ? "Не удалось проверить доступ" : "Нужен вход"}</h1>
    <p>{denied ? "У этой учётной записи нет прав администратора. Данные игры не показаны." :
      offline ? "Сервис авторизации не ответил. Данные игры не загружены. Попробуйте обновить страницу." :
      "Войдите с учётной записью администратора, чтобы открыть панель."}</p>
    <Link className="ops-action" href="/login">{denied ? "Войти с другой учётной записью" : "Перейти ко входу"}</Link>
  </main>;
}
