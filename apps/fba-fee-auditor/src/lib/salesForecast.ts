// Monthly unit sales forecast per SKU, from the owner's planning sheet
// ("Razvan comments with Niv"), transcribed Nov 2026. Covers the rest of 2026
// and all of 2027. Used as the pace stock leaves AWD: every unit sold is a unit
// AWD eventually ships to FBA, oldest first.
//
// To update: edit the rows below. The test checks each SKU's 2027 total
// against the sheet's Total column, so a mistyped month fails loudly.

const MONTHS = [
  "2026-11", "2026-12",
  "2027-01", "2027-02", "2027-03", "2027-04", "2027-05", "2027-06",
  "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12",
] as const;

// SKU: [Nov 26, Dec 26, Jan 27 … Dec 27]
const ROWS: Record<string, number[]> = {
  SPBATH0010: [508, 1500, 1181, 1350, 1350, 1350, 1350, 2500, 850, 450, 500, 750, 508, 1500],
  SPBATH0025: [100, 150, 111, 111, 111, 111, 111, 205, 50, 50, 50, 75, 100, 150],
  SPBATH0021: [1600, 2400, 925, 1200, 1200, 1200, 1200, 2220, 1200, 800, 800, 1200, 1600, 2400],
  SPBATH0031: [500, 750, 7, 145, 145, 145, 145, 407, 150, 144, 250, 375, 500, 750],
  SPBATH0027: [2500, 3750, 1161, 1200, 2200, 1200, 1200, 2313, 1200, 1000, 1250, 1875, 2500, 3750],
  SPBATH0032: [1600, 2400, 967, 900, 1900, 950, 950, 1758, 950, 1000, 800, 1200, 1600, 2400],
  SPBATH0029: [220, 330, 161, 150, 110, 110, 110, 204, 110, 100, 110, 165, 220, 330],
  SPBATH0001: [200, 300, 88, 150, 150, 150, 150, 278, 150, 130, 100, 150, 200, 300],
  SPBATH0007: [108, 162, 71, 54, 54, 54, 54, 100, 54, 54, 54, 81, 108, 162],
  SPBATH0026: [192, 288, 113, 96, 96, 96, 96, 178, 96, 96, 96, 144, 192, 288],
  SPBATH0023: [160, 240, 97, 122, 80, 80, 80, 148, 80, 160, 80, 120, 160, 240],
  SPBATH0030: [100, 150, 32, 50, 50, 50, 50, 75, 75, 50, 50, 75, 100, 150],
  SPPC260001: [60, 90, 38, 40, 40, 40, 40, 60, 40, 30, 30, 45, 60, 90],
  SPBATH0008: [1800, 2700, 13, 20, 20, 20, 20, 5, 5, 30, 900, 1350, 1800, 2700],
  SPBATH0033: [300, 450, 135, 180, 150, 150, 150, 278, 150, 80, 150, 225, 300, 450],
  SPBATH0043: [120, 180, 57, 100, 60, 60, 60, 111, 60, 60, 60, 90, 120, 180],
  SPBATH0034: [5000, 10000, 2521, 3900, 5500, 4500, 4500, 9200, 5500, 5500, 5500, 8250, 5000, 10000],
  SEZ0101002: [750, 850, 724, 1601, 5159, 7839, 13443, 32917, 13832, 3200, 387, 828, 750, 850],
  SEZ0101012: [140, 210, 69, 107, 1500, 3043, 5814, 10477, 5112, 1400, 70, 393, 140, 210],
  SEZ0101006: [90, 135, 75, 136, 1500, 1089, 1369, 3633, 1884, 670, 45, 144, 90, 135],
  SEZ0101011: [20, 30, 5, 78, 1500, 906, 921, 2080, 520, 440, 10, 83, 20, 30],
  SEZTUM001: [4500, 7500, 2100, 450, 550, 550, 1050, 1050, 1400, 2100, 3000, 4500, 4500, 7500],
  A2JP1K0009: [120, 148, 21, 10, 25, 25, 25, 25, 25, 15, 100, 150, 120, 148],
  A2JP1K0004: [240, 374, 121, 25, 40, 40, 40, 40, 40, 55, 113, 170, 240, 374],
  BTBM002: [3570, 6300, 2100, 0, 0, 0, 0, 0, 0, 0, 1500, 1388, 3570, 6300],
  BTBM005: [0, 0, 315, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  // Forecast zero sales: listed so they read as "no sales planned", not "no forecast".
  BTBM008: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  A2JP1K0006: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

/** The sheet's 2027 Total column, kept to check the transcription. */
export const SHEET_TOTALS_2027: Record<string, number> = {
  SPBATH0010: 13639, SPBATH0025: 1235, SPBATH0021: 15945, SPBATH0031: 3163,
  SPBATH0027: 20849, SPBATH0032: 15375, SPBATH0029: 1880, SPBATH0001: 1996,
  SPBATH0007: 900, SPBATH0026: 1587, SPBATH0023: 1447, SPBATH0030: 807,
  SPPC260001: 553, SPBATH0008: 6883, SPBATH0033: 2398, SPBATH0043: 1018,
  SPBATH0034: 69871, SEZ0101002: 81530, SEZ0101012: 28335, SEZ0101006: 10770,
  SEZ0101011: 6593, SEZTUM001: 28750, A2JP1K0009: 689, A2JP1K0004: 1298,
  BTBM002: 14858, BTBM005: 315, BTBM008: 0, A2JP1K0006: 0,
};

/** Lowercased SKU -> "YYYY-MM" -> units. */
export type MonthlyForecast = Record<string, Record<string, number>>;

export const SALES_FORECAST: MonthlyForecast = Object.fromEntries(
  Object.entries(ROWS).map(([sku, units]) => [
    sku.toLowerCase(),
    Object.fromEntries(MONTHS.map((m, i) => [m, units[i] ?? 0])),
  ]),
);

export const FORECAST_SOURCE = "Planning sheet (Razvan comments with Niv), Nov 2026 – Dec 2027";
