import type { ReactNode } from "react";
import "./operations.css";

export const metadata = { title: "Domino · Панель управления", description: "Поддержка игроков и модерация Domino." };

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="ru"><body>{children}</body></html>;
}
