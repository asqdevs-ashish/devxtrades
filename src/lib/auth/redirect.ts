/**
 * Post-login redirect target. Only same-site absolute paths are allowed ("/settings?tab=x"); anything that could
 * leave the site ("//evil.com", "/\\evil.com", "https://…", "javascript:") or loop back into auth falls back to "/".
 */
export function safeRedirect(next: string | null | undefined): string {
  if (typeof next !== "string" || !next) return "/";
  let value = next.trim();
  try {
    value = decodeURIComponent(value);
  } catch {
    return "/";
  }
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f\\]/.test(value)) return "/";
  if (value.length > 512) return "/";
  try {
    const url = new URL(value, "http://devxtrades.invalid");
    if (url.origin !== "http://devxtrades.invalid") return "/";
    if (url.pathname === "/login" || url.pathname.startsWith("/api/")) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

/** Short, human label for a browser profile from its User-Agent (no fingerprinting: UA string only). */
export function deviceLabel(userAgent: string | null | undefined, standalone = false): string {
  const ua = userAgent ?? "";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "macOS"
            : /CrOS/.test(ua)
              ? "ChromeOS"
              : /Linux/.test(ua)
                ? "Linux"
                : "Unknown OS";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /SamsungBrowser/.test(ua)
        ? "Samsung Internet"
        : /Firefox\/|FxiOS/.test(ua)
          ? "Firefox"
          : /CriOS|Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Browser";
  return `${browser} on ${os}${standalone ? " (installed app)" : ""}`;
}
