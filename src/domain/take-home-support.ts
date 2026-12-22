import {
  getTakeHomeYearPreset,
  SUPPORTED_TAKE_HOME_YEARS,
} from "../rules/jp/take-home/year-presets";

export const TAKE_HOME_SUPPORTED_YEARS = SUPPORTED_TAKE_HOME_YEARS;

export const DEFAULT_TAKE_HOME_SUPPORTED_YEAR = TAKE_HOME_SUPPORTED_YEARS[0];

export function isTakeHomeSupportedYear(year: number): boolean {
  return getTakeHomeYearPreset(year) !== null;
}
