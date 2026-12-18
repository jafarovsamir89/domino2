"use client";
import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { fetchApiResult } from "../../lib/api";
import s from "./players.module.css";

export function BanReview({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const lock = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [reason, setReason] = useState("");
  const [period, setPeriod] = useState("day");
  const [phase, setPhase] = useState<"edit" | "review" | "sending" | "done">("edit");
  const [error, setError] = useState("");
  const [refreshing, refresh] = useTransition();
  function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!reason.trim()) { setError("Укажите причину блокировки."); return; }
    setError("");
    setPhase("review");
  }
  async function confirm() {
    if (phase !== "review" || lock.current) return;
    lock.current = true;
    setPhase("sending");
    const response = await fetchApiResult<{ ban?: { id?: string; playerId?: string } }>("/admin/players/" + encodeURIComponent(id) + "/ban", {
      method: "POST",
      json: { reason: reason.trim(), expiresAt: period === "day" ? new Date(Date.now() + 86_400_000).toISOString() : null }
    });
    if (!response.ok) {
      // A connection failure may come after a successful write. Do not retry blindly.
      if (!response.status || response.status >= 500) {
        setError("Результат не подтверждён. Обновите карточку и проверьте историю перед повтором.");
        setPhase("done");
      } else {
        setError(response.status === 401 || response.status === 403 ? "Недостаточно прав или сессия истекла." : "Блокировка не подтверждена. Проверьте введённые данные.");
        setPhase("edit");
      }
    } else if (!response.data?.ban?.id || response.data.ban.playerId !== id) {
      setError("Не получено подтверждение для этого игрока. Проверьте историю перед повтором.");
      setPhase("done");
    } else {
      setError(""); setPhase("done");
      refresh(() => router.refresh());
    }
    lock.current = false;
  }
  if (phase === "done") return <p role="status">{error || "Запрос подтверждён. Обновляем историю блокировок."} {error && <button type="button" disabled={refreshing} className={s.secondary} onClick={() => window.location.reload()}>Обновить карточку</button>}</p>;
  // A native disclosure may already be open before React hydrates.
  return <details className={s.disclose} suppressHydrationWarning>
    <summary>Заблокировать игрока</summary>
    {phase === "edit" ? <form onSubmit={review} className={s.form}>
      <label className={s.field}>Причина<textarea disabled={!ready} required maxLength={256} rows={2} value={reason} onChange={e=>setReason(e.target.value)} /></label>
      <label className={s.field}>Срок<select disabled={!ready} value={period} onChange={e=>setPeriod(e.target.value)}><option value="day">24 часа</option><option value="indefinite">Бессрочно</option></select></label>
      {error && <p role="alert">{error}</p>}
      <div><button type="submit" disabled={!ready} className={s.secondary}>Проверить перед блокировкой</button></div>
    </form> : <div className={s.form}>
      <p role="status"><strong>{name}</strong> · ID: {id}<br/>Срок: {period === "day" ? "24 часа с момента подтверждения" : "бессрочно, до ручного отзыва"}<br/>Причина: {reason.trim()}</p>
      <div className={s.actions}>
        <button className={s.secondary} type="button" disabled={phase === "sending"} onClick={()=>{setError("");setPhase("edit");}}>Назад к причине</button>
        <button className={s.danger} type="button" disabled={phase === "sending"} onClick={confirm}>{phase === "sending" ? "Отправка…" : "Подтвердить блокировку"}</button>
      </div>
    </div>}
  </details>;
}
