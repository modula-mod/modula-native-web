// Authed media for the web shell. Attachment and post-media URLs are absolute
// API URLs whose access is re-checked against the bearer token, so a plain
// <img src> gets a 403 for anything non-public. API-origin media therefore
// goes through the session's authedBlob and an object URL, revoked by the
// component that showed it. A genuinely external https URL is shown as-is;
// anything else (data:, javascript:, plain http) is never rendered.
import { GREENFIELD_API_ORIGIN } from "../../../../../packages/api-client/src/client";

export interface ResolvedMedia {
  src: string;
  revoke: () => void;
}

export function isApiMedia(url: string): boolean {
  return url.startsWith("/") || url.startsWith(`${GREENFIELD_API_ORIGIN}/`);
}

export async function resolveMedia(
  url: string,
  authedBlob: (url: string) => Promise<Blob>,
): Promise<ResolvedMedia | null> {
  if (isApiMedia(url)) {
    const blob = await authedBlob(url);
    const src = URL.createObjectURL(blob);
    return { src, revoke: () => URL.revokeObjectURL(src) };
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return { src: parsed.toString(), revoke: () => {} };
  } catch {
    return null;
  }
  return null;
}
