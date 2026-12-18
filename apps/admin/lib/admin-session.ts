import { cache } from "react";
import { fetchAuthedApiResult } from "./server-api";

type AdminSessionResponse = {
  user: {
    id: string; email: string; name: string; image: string | null; role?: string | null;
  };
  session: { id: string; expiresAt: string };
} | null;

// React cache shares this check within one render only, not across users.
export const getAdminSessionResult = cache(() =>
  fetchAuthedApiResult<AdminSessionResponse>("/platform/session", null)
);

export async function getAdminSession() {
  return (await getAdminSessionResult()).data;
}

export function isAdminRole(role: string | null | undefined) {
  return role === "admin" || role === "superadmin";
}
