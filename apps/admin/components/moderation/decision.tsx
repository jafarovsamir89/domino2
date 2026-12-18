"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fetchApiResult } from "../../lib/api";
import s from "./queue.module.css";

type Kind = "reports" | "feedback" | "bans";
type Decision = "resolved" | "rejected" | "revoke";
type MutationResponse = Partial<Record<"report" | "feedback" | "ban", {
  id?: string; status?: string; revokedAt?: string | null;
}>>;
const labels: Record<Decision, string> = {
  resolved: "Закрыть как решённое", rejected: "Отклонить", revoke: "Снять блокировку"
};

export function ModerationDecision({ kind, id, subject, expiresAt }: {
  kind: Kind; id: string; subject: string; expiresAt?: string | null;
}) {
  const router = useRouter();
  const [choice, choose] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  const [interactive, setInteractive] = useState(false);
  const [updating, startTransition] = useTransition();
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const noticeBox = useRef<HTMLDivElement>(null);
  useEffect(() => { setInteractive(true); }, []);
  useEffect(() => { if (choice) confirm.current?.focus(); }, [choice]);
  useEffect(() => { if (notice || saved) noticeBox.current?.focus(); }, [notice, saved]);
  const noun = kind === "reports" ? "жалобу" : "обращение";
  const choices: Decision[] = kind === "bans" ? ["revoke"] : ["resolved", "rejected"];
  const label = (act: Decision) => act === "resolved" && kind === "reports" ? "Закрыть как решённую" : labels[act];

  function cancel() {
    choose(null);
    const previous = opener.current?.dataset.choice;
    requestAnimationFrame(() => document.getElementById(`decision-${kind}-${id}-${previous}`)?.focus());
  }

  async function submit() {
    if (!choice || lock.current) return;
    lock.current = true;
    if (kind === "bans" && expiresAt && !(Date.parse(expiresAt) > Date.now())) {
      setNotice("Срок блокировки истёк. Обновите список, чтобы увидеть актуальное состояние.");
      return;
    }
    setBusy(true);
    const endpoint = `/admin/${kind}/${encodeURIComponent(id)}${kind === "bans" ? "/revoke" : ""}`;
    const result = await fetchApiResult<MutationResponse>(endpoint, {
      method: "PATCH", ...(kind !== "bans" ? { json: { status: choice } } : {})
    });
    const row = result.ok && result.data?.[kind === "bans" ? "ban" : kind === "reports" ? "report" : "feedback"];
    if (!row || row.id !== id || (kind === "bans" ? !row.revokedAt : row.status !== choice)) {
      const denied = result.status === 401 || result.status === 403;
      setNotice(denied ? "Не хватает прав или сессия завершилась. Войдите в панель снова."
        : "Изменение не подтверждено. Обновите список перед повторной попыткой.");
      setBusy(false);
      return;
    }
    setSaved(true);
    setBusy(false);
    startTransition(() => router.refresh());
  }

  return <div className={s.decisions}>
    {notice ? <div ref={noticeBox} tabIndex={-1} role="alert"><p>{notice}</p>
      <button type="button" className={s.button} onClick={() => window.location.reload()}>Обновить список</button>
    </div> : saved ? <div ref={noticeBox} tabIndex={-1} role="status">{updating ? "Сохранено. Обновляем список…" : "Сохранено."}</div>
    : choice ? <div role="group" aria-label="Подтверждение решения">
      <p>{kind === "bans" ? <>Снять эту блокировку у игрока <strong>{subject}</strong>?</>
        : <>{choice === "resolved" ? "Закрыть" : "Отклонить"} {noun} <strong>{subject}</strong>? Пользователю не будет отправлено сообщение.</>}</p>
      <div className={s.buttons}>
        <button ref={confirm} className={s.button} type="button" onClick={cancel} disabled={busy}>Отмена</button>
        <button className={s.button} type="button" onClick={submit} disabled={busy}>{busy ? "Сохранение…" : "Подтвердить"}</button>
      </div></div> : <div className={s.buttons}>
      {choices.map((act) => <button key={act} id={`decision-${kind}-${id}-${act}`} data-choice={act} disabled={!interactive} className={s.button} type="button"
        onClick={(event) => { opener.current = event.currentTarget; choose(act); }}>{label(act)}</button>)}
    </div>}
  </div>;
}
