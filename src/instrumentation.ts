/**
 * Runs once when the Next.js server starts (dev or production). Everything Node.js-specific lives in
 * src/server/startup.ts and is imported only inside the `nodejs` branch, as the Next.js instrumentation guide
 * recommends, so the Edge build never traces node:sqlite / node:crypto.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startServer } = await import("./server/startup");
    startServer();
  }
}
