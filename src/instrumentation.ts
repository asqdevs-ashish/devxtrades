/**
 * Runs once when the Next.js server starts (dev or production). Opens SQLite (applying migrations) and starts
 * the background alert worker in the Node.js runtime. The worker stops when the server process stops.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getDb } = await import("./server/db");
  try {
    getDb();
  } catch (err) {
    console.error("[devxtrades] SQLite database could not be opened:", err);
    return;
  }
  const { startAlertWorker } = await import("./server/alertWorker");
  startAlertWorker();
}
