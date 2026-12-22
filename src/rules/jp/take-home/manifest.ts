import {
  getTakeHomeYearPreset,
  SUPPORTED_TAKE_HOME_YEARS,
  TAKE_HOME_YEAR_PRESETS,
  takeHomeYearPreset2026,
  type TakeHomeYearPreset,
  type TakeHomeYearPresetDefaults,
} from "./year-presets";

export {
  getTakeHomeYearPreset,
  SUPPORTED_TAKE_HOME_YEARS,
  TAKE_HOME_YEAR_PRESETS,
  takeHomeYearPreset2026,
  type TakeHomeYearPreset,
  type TakeHomeYearPresetDefaults,
};

export const takeHomeRulePackage2026 = {
  id: takeHomeYearPreset2026.id,
  targetYear: 2026 as const,
  incomeTaxRules: takeHomeYearPreset2026.incomeTax.rules,
  healthInsuranceRules: takeHomeYearPreset2026.socialInsurance.healthRules,
  careInsuranceRules: takeHomeYearPreset2026.socialInsurance.careRules,
  additionalInsuranceRules:
    takeHomeYearPreset2026.socialInsurance.additionalRules,
  pensionRule: takeHomeYearPreset2026.socialInsurance.pensionRule,
  employmentInsuranceRules:
    takeHomeYearPreset2026.socialInsurance.employmentRules,
  healthStandardRemunerationTable:
    takeHomeYearPreset2026.socialInsurance.healthStandardRemunerationTable,
  pensionStandardRemunerationTable:
    takeHomeYearPreset2026.socialInsurance.pensionStandardRemunerationTable,
  standardBonusRule: takeHomeYearPreset2026.socialInsurance.standardBonusRule,
  prefectures: takeHomeYearPreset2026.socialInsurance.prefectures,
  allRules: takeHomeYearPreset2026.allRules,
} as const;

export type TakeHomeRulePackage = typeof takeHomeRulePackage2026;
