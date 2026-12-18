"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";

export function RefreshOverview() {
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  return <button type="button" className="ops-action ops-secondary" disabled={pending} aria-busy={pending}
    onClick={() => startTransition(() => router.refresh())}>{pending ? "Обновляем…" : "Обновить данные"}</button>;
}
