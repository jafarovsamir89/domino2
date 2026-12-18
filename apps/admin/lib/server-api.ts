import { cookies } from "next/headers";

import { fetchApiResult } from "./api";

/** Server-only reads. Never trust a role or identity supplied by the client. */
export async function fetchAuthedApiResult<T>(path: string, emptyBodyValue?: T) {
  const cookieHeader = (await cookies()).toString();
  return fetchApiResult<T>(path, {
    headers: cookieHeader ? { cookie: cookieHeader } : undefined,
    signal: AbortSignal.timeout(8000)
  }, emptyBodyValue);
}

export async function fetchAuthedApi<T>(path: string) {
  return (await fetchAuthedApiResult<T>(path)).data;
}
