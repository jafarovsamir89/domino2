"use client";

import type { FormEvent } from "react";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

import { authClient } from "../lib/auth-client";

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const autoGoogleStartedRef = useRef(false);

  function getCallbackURL() {
    if (typeof window !== "undefined") {
      const searchParams = new URLSearchParams(window.location.search);
      const callbackURL = searchParams.get("callbackURL");
      if (callbackURL) {
        return callbackURL;
      }
    }

    return "/dashboard";
  }

  async function handleEmailSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setStatus(null);
    const callbackURL = getCallbackURL();

    try {
      const { error } = await authClient.signIn.email({
        email,
        password,
        rememberMe: true,
        callbackURL
      });

      if (error) {
        setStatus(error.message || "Не удалось войти");
        setIsSubmitting(false);
        return;
      }

      if (callbackURL.startsWith("http://") || callbackURL.startsWith("https://")) {
        window.location.assign(callbackURL);
        return;
      }

      router.push(callbackURL);
      router.refresh();
    } catch { setStatus("Сервис входа недоступен. Попробуйте ещё раз."); setIsSubmitting(false); }
  }

  async function handleGoogleSignIn() {
    setIsSubmitting(true);
    setStatus(null);

    try {
      const { error } = await authClient.signIn.social({
        provider: "google",
        callbackURL: getCallbackURL()
      });

      if (error) {
        setStatus(error.message || "Не удалось войти через Google");
        setIsSubmitting(false);
      }
    } catch { setStatus("Не удалось подключиться к сервису входа."); setIsSubmitting(false); }
  }

  useEffect(() => {
    if (autoGoogleStartedRef.current) return;
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    if (params.get("autogoogle") !== "1") return;

    autoGoogleStartedRef.current = true;
    void handleGoogleSignIn();
  }, []);

  return <div className="ops-form">
    <form className="ops-form" onSubmit={handleEmailSignIn}>
      <label>Электронная почта<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>Пароль<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
      <button type="submit" disabled={isSubmitting}>{isSubmitting ? "Подождите…" : "Войти"}</button>
    </form>
    <button className="ops-secondary" type="button" onClick={handleGoogleSignIn} disabled={isSubmitting}>Войти через Google</button>
    <div className="ops-actions"><Link href="/forgot-password">Забыли пароль?</Link><Link href="/verify-email">Подтвердить почту</Link></div>
    {status && <p className="ops-alert" role="alert">{status}</p>}
  </div>;
}
