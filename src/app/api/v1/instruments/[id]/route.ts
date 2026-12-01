import { getInstrument } from "@/lib/market/instruments";
import { providerStatuses } from "@/lib/providers";
import { fail, ok } from "@/lib/api/respond";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const instrument = getInstrument(decodeURIComponent(id));
  if (!instrument) return fail(404, "NOT_FOUND", `Instrument ${id} is not in the catalogue`);
  const statuses = providerStatuses();
  return ok({
    instrument,
    sources: instrument.sources.map((s) => {
      const st = statuses.find((p) => p.provider === s.provider);
      return { ...s, configured: st?.configured ?? false, realtime: st?.realtime ?? "none" };
    }),
  });
}