import { redirect } from "next/navigation";
import { getAdminSessionResult } from "../lib/admin-session";

export default async function HomePage() {
  const session = await getAdminSessionResult();
  redirect((session.ok && !session.data?.user) || session.status === 401 ? "/login" : "/dashboard");
}
