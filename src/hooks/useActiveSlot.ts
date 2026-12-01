"use client";

import { useAppStore } from "@/store/useAppStore";
import { DEFAULT_SYMBOL } from "@/lib/market/instruments";

export function useActiveSlot() {
  const slots = useAppStore((s) => s.slots);
  const activeSlot = useAppStore((s) => s.activeSlot);
  const slot = slots[activeSlot] ?? slots[0] ?? { instrumentId: DEFAULT_SYMBOL, timeframe: "15m" };
  return { ...slot, index: activeSlot };
}