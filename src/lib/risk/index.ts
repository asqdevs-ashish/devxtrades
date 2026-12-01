import type { Instrument } from "@/lib/market/types";

export interface RiskInput {
  accountBalance: number;
  riskPercent: number;
  entry: number;
  stop: number;
  target?: number;
  direction: "long" | "short";
  /** Pip value per 1.00 lot in account currency. */
  pipValuePerLot: number;
  pipSize: number;
}

export interface RiskResult {
  stopDistance: number;
  stopPips: number;
  targetDistance: number | null;
  targetPips: number | null;
  riskRewardRatio: number | null;
  riskAmount: number;
  rewardAmount: number | null;
  positionSizeLots: number;
  positionSizeUnits: number;
  notionalValue: number;
  riskPercentOfAccount: number;
  rewardPercentOfAccount: number | null;
}

/** Value of one pip for `lots`, expressed in the quote currency. */
export function pipValueQuote(lots: number, contractSize: number, pipSize: number): number {
  return lots * contractSize * pipSize;
}

/**
 * Convert a pip value from the pair's quote currency into the account currency.
 * Only exact conversions we can derive from the same instrument are supported, otherwise null.
 */
export function pipValueInAccount(
  instrument: Instrument,
  lots: number,
  price: number,
  accountCurrency = "USD",
): number | null {
  if (!instrument.pipSize) return null;
  const quoteValue = pipValueQuote(lots, instrument.contractSize, instrument.pipSize);
  if (instrument.quote === accountCurrency) return quoteValue;
  if (instrument.base === accountCurrency && price > 0) return quoteValue / price;
  return null;
}

export function calculateRisk(input: RiskInput): RiskResult {
  const { accountBalance, riskPercent, entry, stop, target, direction, pipValuePerLot, pipSize } = input;
  const stopDistance = Math.abs(entry - stop);
  const stopPips = pipSize > 0 ? stopDistance / pipSize : 0;
  const targetDistance = target !== undefined ? Math.abs(target - entry) : null;
  const targetPips = targetDistance !== null && pipSize > 0 ? targetDistance / pipSize : null;
  const riskAmount = (accountBalance * riskPercent) / 100;
  const perLotRisk = stopPips * pipValuePerLot;
  const positionSizeLots = perLotRisk > 0 ? riskAmount / perLotRisk : 0;
  const rewardAmount =
    targetDistance !== null && pipValuePerLot > 0 && pipSize > 0
      ? positionSizeLots * (targetDistance / pipSize) * pipValuePerLot
      : null;
  const rrValid =
    targetDistance !== null &&
    stopDistance > 0 &&
    ((direction === "long" && target! > entry) || (direction === "short" && target! < entry));
  return {
    stopDistance,
    stopPips,
    targetDistance,
    targetPips,
    riskRewardRatio: rrValid && stopDistance > 0 ? (targetDistance as number) / stopDistance : null,
    riskAmount,
    rewardAmount,
    positionSizeLots,
    positionSizeUnits: positionSizeLots * 100_000,
    notionalValue: positionSizeLots * 100_000 * entry,
    riskPercentOfAccount: accountBalance > 0 ? (riskAmount / accountBalance) * 100 : 0,
    rewardPercentOfAccount:
      rewardAmount !== null && accountBalance > 0 ? (rewardAmount / accountBalance) * 100 : null,
  };
}

/** Crypto/CFD position size from a fixed risk amount and a stop distance in price units. */
export function positionSizeUnits(riskAmount: number, entry: number, stop: number): number {
  const distance = Math.abs(entry - stop);
  if (distance <= 0) return 0;
  return riskAmount / distance;
}

export interface TradeCostInput {
  entry: number;
  exit: number;
  units: number;
  direction: "long" | "short";
  feePercent?: number;
  slippagePercent?: number;
  spread?: number;
}

/** Net P&L for a single paper/backtest fill including fees, slippage and half-spread. */
export function netPnl({
  entry,
  exit,
  units,
  direction,
  feePercent = 0,
  slippagePercent = 0,
  spread = 0,
}: TradeCostInput): number {
  const slip = slippagePercent * 2;
  const adjustedEntry = direction === "long" ? entry + spread / 2 : entry - spread / 2;
  const adjustedExit = direction === "long" ? exit - spread / 2 : exit + spread / 2;
  const gross = direction === "long" ? (adjustedExit - adjustedEntry) * units : (adjustedEntry - adjustedExit) * units;
  const notional = (Math.abs(adjustedEntry) + Math.abs(adjustedExit)) * units;
  const fees = (notional * feePercent) / 100;
  const slippage = (notional * slip) / 100;
  return gross - fees - slippage;
}

/** Percentage change between two prices. */
export function pctChange(from: number, to: number): number {
  if (!Number.isFinite(from) || from === 0) return 0;
  return ((to - from) / from) * 100;
}