import { LoginForm } from "../../components/login-form";

export default function LoginPage() {
  return <main className="ops-auth">
    <span className="ops-kicker">Domino · Вход</span>
    <h1>Войти в аккаунт</h1><p>Для доступа к панели нужны права администратора.</p>
    <LoginForm />
  </main>;
}
