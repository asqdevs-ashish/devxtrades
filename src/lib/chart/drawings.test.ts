import { describe, expect, it } from "vitest";
import { DRAWABLE_TYPES, DRAWING_TOOLS, linearRegression, pointsNeeded, positionStats, VARIABLE_POINTS } from "./drawings";

describe("drawing catalogue", () => {
  it("covers every mandatory tool family", () => {
    const required = [
      "horizontal", "vertical", "trendline", "ray", "extended", "hray", "hsegment", "vsegment",
      "rectangle", "circle", "ellipse", "triangle", "polygon", "polyline", "arc",
      "channel", "priceChannel", "regression", "pitchfork",
      "fibRetracement", "fibExtensionLevels", "fibExtension", "fibFan", "fibArcs", "fibTimeZones", "fibChannel",
      "gannFan", "gannBox", "gannSquare",
      "elliottImpulse", "elliottCorrection", "abcd", "headShoulders",
      "brush", "highlighter", "path", "text", "note", "arrow", "callout",
      "priceRange", "dateRange", "measure", "barsPattern",
      "longPosition", "shortPosition",
    ];
    for (const t of required) expect(DRAWABLE_TYPES.has(t), t).toBe(true);
  });

  it("has a click count for every tool", () => {
    expect(pointsNeeded("horizontal")).toBe(1);
    expect(pointsNeeded("pitchfork")).toBe(3);
    expect(pointsNeeded("elliottImpulse")).toBe(6);
    expect(pointsNeeded("headShoulders")).toBe(7);
    expect(pointsNeeded("polygon")).toBe(VARIABLE_POINTS);
    expect(pointsNeeded("brush")).toBe(0);
    for (const t of DRAWING_TOOLS) expect(typeof t.points).toBe("number");
  });
});

describe("position tool maths", () => {
  it("sizes a EUR/USD long by risk and reports pips, lots and P/L", () => {
    const st = positionStats({
      entry: 1.1,
      stop: 1.095,
      target: 1.115,
      accountBalance: 10_000,
      riskPercent: 1,
      contractSize: 100_000,
      pipSize: 0.0001,
    });
    expect(st.riskAmount).toBe(100);
    expect(st.stopPips).toBeCloseTo(50, 6);
    expect(st.targetPips).toBeCloseTo(150, 6);
    expect(st.units).toBeCloseTo(20_000, 3);
    expect(st.lots).toBeCloseTo(0.2, 6);
    expect(st.rr).toBeCloseTo(3, 6);
    expect(st.loss).toBeCloseTo(100, 6);
    expect(st.profit).toBeCloseTo(300, 6);
  });

  it("crypto has no lots or pips", () => {
    const st = positionStats({ entry: 60000, stop: 59000, target: 63000, accountBalance: 5000, riskPercent: 2 });
    expect(st.units).toBeCloseTo(0.1, 9);
    expect(st.lots).toBeNull();
    expect(st.stopPips).toBeNull();
  });

  it("zero-distance stop yields zero size instead of Infinity", () => {
    expect(positionStats({ entry: 1, stop: 1, target: 2, accountBalance: 1000, riskPercent: 1 }).units).toBe(0);
  });
});

describe("linear regression", () => {
  it("recovers an exact line with σ = 0", () => {
    const fit = linearRegression([3, 5, 7, 9, 11])!;
    expect(fit.slope).toBeCloseTo(2, 12);
    expect(fit.intercept).toBeCloseTo(3, 12);
    expect(fit.sigma).toBeCloseTo(0, 12);
  });
});
