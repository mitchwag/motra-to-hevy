import type { DistanceUnit } from "./types";

export const LB_TO_KG = 0.45359237;

export function normWeightUnit(u: string | null | undefined): "kg" | "lb" | null {
  const s = (u ?? "").toLowerCase().trim();
  if (/^(lb|lbs|pound)/.test(s)) return "lb";
  if (/^(kg|kgs|kilo)/.test(s)) return "kg";
  return null;
}

const DIST: Record<DistanceUnit, number> = { m: 1, km: 1000, mi: 1609.344, yd: 0.9144, ft: 0.3048 };

export function normDistUnit(u: string | null | undefined): DistanceUnit | null {
  const s = (u ?? "").toLowerCase().trim();
  if (/^(km|kilomet)/.test(s)) return "km";
  if (/^(mi|mile)/.test(s)) return "mi";
  if (/^(yd|yard)/.test(s)) return "yd";
  if (/^(ft|feet|foot)/.test(s)) return "ft";
  if (/^(m|meter|metre|mtr)s?$/.test(s)) return "m";
  return null;
}

export const toKg = (v: number, unit: "kg" | "lb") => (unit === "lb" ? v * LB_TO_KG : v);
export const toMeters = (v: number, unit: DistanceUnit) => v * (DIST[unit] ?? 1);
