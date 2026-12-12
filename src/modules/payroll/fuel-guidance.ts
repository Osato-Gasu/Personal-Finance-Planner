import {
  COMMUTING_FUEL_FIELDS,
  type CommutingFuelMissingField,
} from "../../domain/payroll";

const FUEL_FIELD_LABELS: Readonly<Record<CommutingFuelMissingField, string>> = {
  averageWorkdaysPerMonthTenths: "出勤日数（月平均）",
  roundTripDistanceKmTenths: "往復距離（日）",
  fuelEfficiencyKmPerLiterTenths: "燃費",
  gasolinePriceYenPerLiter: "ガソリン単価（1L）",
};

/** 燃料の推定が未計算のときの案内。全項目が空なら入力の要求、一部なら不足項目だけを示す。 */
export function fuelMissingGuidance(
  missing: readonly CommutingFuelMissingField[],
): string {
  if (missing.length === 0) return "";
  const labels = missing.map((field) => FUEL_FIELD_LABELS[field]).join("、");
  if (missing.length === COMMUTING_FUEL_FIELDS.length)
    return `推定ガソリン代を計算するには、次の入力が必要です：${labels}。`;
  return `推定ガソリン代は未計算です。未入力の項目：${labels}。入力して保存すると計算します。`;
}
