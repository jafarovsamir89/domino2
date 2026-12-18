"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "../lib/auth-client";

export function SessionControl() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function leave() {
    setBusy(true); setFailed(false);
    try {
      const result = await authClient.signOut();
      if (result.error) throw Error();
      router.replace("/login"); router.refresh();
    } catch { setFailed(true); setBusy(false); }
  }
  return <div><button type="button" className="ops-action ops-secondary" disabled={busy} onClick={leave}>{busy ? "Выходим…" : "Выйти"}</button>
    {failed && <p role="alert" className="ops-alert">Выход не подтверждён. Попробуйте ещё раз.</p>}</div>;
}
