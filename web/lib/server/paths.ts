// Pure path checks. No framework imports, so they can be unit tested directly.

/** Accepts only a path inside this application as a post-sign-in destination. */
export function safeReturnPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.includes("://")) return "/";
  return value.length > 200 ? "/" : value;
}
