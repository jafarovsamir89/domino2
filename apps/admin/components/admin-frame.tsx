import Link from "next/link";
import type { ReactNode } from "react";

const sections = [
  { label: "Игра", items: [["dashboard","Обзор"],["players","Игроки"]] },
  { label: "Модерация", items: [["reports","Жалобы"],["bans","Блокировки"],["feedback","Обращения"]] },
  { label: "Управление", items: [["audit","Журнал действий"],["economy","Экономика"]] }
] as const;

type AdminFrameProps = {
  active?: "dashboard" | "players" | "reports" | "feedback" | "bans" | "audit" | "economy" | "home" | "auth";
  actions?: ReactNode; children: ReactNode; description?: string; eyebrow?: string; footer?: ReactNode; title: string;
};

export function AdminFrame({active, actions, children, description, footer, title}: AdminFrameProps) {
  const navigation = sections.map(({label, items}) =>
    <div key={label} className="ops-nav-group">
      <span>{label}</span>
      {items.map(([key, name]) => <Link key={key} href={'/' + key} aria-current={key === active ? "page" : undefined}>{name}</Link>)}
    </div>
  );
  return <div className="ops-shell">
    <a className="ops-skip" href="#workspace">К содержимому</a>
    <aside className="ops-rail">
      <Link className="ops-brand" href="/dashboard">Domino <span>Управление</span></Link>
      <nav className="ops-desktop-nav" aria-label="Управление">{navigation}</nav>
      <details className="ops-mobile-nav" key={active}><summary>Меню</summary><nav aria-label="Управление">{navigation}</nav></details>
    </aside>
    <main className="ops-main" id="workspace">
      <header className="ops-header"><h1>{title}</h1>{description && <p>{description}</p>}{actions && <div className="ops-actions">{actions}</div>}</header>
      {children}
      {footer && <footer>{footer}</footer>}
    </main>
  </div>;
}
