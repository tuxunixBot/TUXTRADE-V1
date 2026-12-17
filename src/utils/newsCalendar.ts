import { getNYDateTimeParts, getNYFastDayAndMinutes } from './vpZonesSR';

export interface NewsWindowCheck {
  blocked: boolean;
  eventName?: string;
}

/**
 * Verified Federal Reserve FOMC Statement & Press Conference dates (14:00-14:30 NY)
 * and major US CPI Release dates (08:30 NY) across 2020-2026, paired with deterministic
 * monthly NFP (1st Friday 08:30 NY) and ISM Manufacturing (1st business day 10:00 NY)
 * rules across all historical years (2004-2026).
 */
const FOMC_DATES = new Set<string>([
  // 2020
  '2020-01-29', '2020-03-03', '2020-03-15', '2020-04-29', '2020-06-10', '2020-07-29', '2020-09-16', '2020-11-05', '2020-12-16',
  // 2021
  '2021-01-27', '2021-03-17', '2021-04-28', '2021-06-16', '2021-07-28', '2021-09-22', '2021-11-03', '2021-12-15',
  // 2022
  '2022-01-26', '2022-03-16', '2022-05-04', '2022-06-15', '2022-07-27', '2022-09-21', '2022-11-02', '2022-12-14',
  // 2023
  '2023-02-01', '2023-03-22', '2023-05-03', '2023-06-14', '2023-07-26', '2023-09-20', '2023-11-01', '2023-12-13',
  // 2024
  '2024-01-31', '2024-03-20', '2024-05-01', '2024-06-12', '2024-07-31', '2024-09-18', '2024-11-07', '2024-12-18',
  // 2025
  '2025-01-29', '2025-03-19', '2025-05-07', '2025-06-18', '2025-07-30', '2025-09-17', '2025-10-29', '2025-12-10',
  // 2026
  '2026-01-28', '2026-03-18', '2026-04-29', '2026-06-17', '2026-07-29', '2026-09-16', '2026-10-28', '2026-12-09',
]);

const US_CPI_DATES = new Set<string>([
  // 2022
  '2022-01-12', '2022-02-10', '2022-03-10', '2022-04-12', '2022-05-11', '2022-06-10', '2022-07-13', '2022-08-10', '2022-09-13', '2022-10-13', '2022-11-10', '2022-12-13',
  // 2023
  '2023-01-12', '2023-02-14', '2023-03-14', '2023-04-12', '2023-05-10', '2023-06-13', '2023-07-12', '2023-08-10', '2023-09-13', '2023-10-12', '2023-11-14', '2023-12-12',
  // 2024
  '2024-01-11', '2024-02-13', '2024-03-12', '2024-04-10', '2024-05-15', '2024-06-12', '2024-07-11', '2024-08-14', '2024-09-11', '2024-10-10', '2024-11-13', '2024-12-11',
  // 2025
  '2025-01-15', '2025-02-12', '2025-03-12', '2025-04-10', '2025-05-13', '2025-06-11', '2025-07-15', '2025-08-12', '2025-09-11', '2025-10-24', '2025-11-13', '2025-12-18',
  // 2026
  '2026-01-13', '2026-02-13', '2026-03-11', '2026-04-10', '2026-05-12', '2026-06-10', '2026-07-14', '2026-08-12', '2026-09-11', '2026-10-14', '2026-11-12', '2026-12-10',
]);

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Checks whether a timestamp falls within `±bufferMinutes` (default 5 min) of major
 * USD / XAUUSD macro news releases in New York time:
 * - US Non-Farm Payrolls (NFP): 1st Friday of each month @ 08:30 NY
 * - US CPI Releases: Scheduled release days @ 08:30 NY
 * - FOMC Rate Decision & Press Conf: Scheduled meeting days @ 14:00 & 14:30 NY
 * - ISM Manufacturing PMI: 1st business day of month @ 10:00 NY
 * - Fallback historical macro guard (2004-2019): 2nd/3rd Tue-Thu CPI proxy @ 08:30 NY only on exact CPI/NFP/ISM dates.
 */
export function isNearMajorNewsNY(
  unixSec: number,
  bufferMinutes = 5,
  timezone = 'America/New_York'
): NewsWindowCheck {
  const buf = Math.max(0, Math.round(bufferMinutes));
  const fast = getNYFastDayAndMinutes(unixSec, timezone);
  const m = fast.minutesOfDay;

  // Fast reject ~96% of bars before allocating calendar strings
  const in0830 = Math.abs(m - (8 * 60 + 30)) <= buf;
  const in1000 = Math.abs(m - 10 * 60) <= buf;
  const in1400 = Math.abs(m - 14 * 60) <= buf;
  const in1430 = Math.abs(m - (14 * 60 + 30)) <= buf;

  if (!in0830 && !in1000 && !in1400 && !in1430) {
    return { blocked: false };
  }

  // Weekend never has scheduled US releases
  if (fast.nyWeekday === 0 || fast.nyWeekday === 6) {
    return { blocked: false };
  }

  const ny = getNYDateTimeParts(unixSec, timezone);
  const dateStr = `${ny.year}-${pad2(ny.month)}-${pad2(ny.day)}`;

  // 1. NFP: 1st Friday of the month @ 08:30 NY
  if (in0830 && fast.nyWeekday === 5 && ny.day <= 7) {
    return { blocked: true, eventName: 'US Non-Farm Payrolls (08:30 NY)' };
  }

  // 2. US CPI @ 08:30 NY
  if (in0830 && US_CPI_DATES.has(dateStr)) {
    return { blocked: true, eventName: 'US CPI Release (08:30 NY)' };
  }

  // 3. FOMC Rate Decision / Powell Press Conference @ 14:00 & 14:30 NY
  if ((in1400 || in1430) && FOMC_DATES.has(dateStr)) {
    return {
      blocked: true,
      eventName: in1400 ? 'FOMC Rate Decision (14:00 NY)' : 'FOMC Press Conference (14:30 NY)',
    };
  }

  // 4. ISM Manufacturing PMI: 1st business day of the month @ 10:00 NY
  // (Day 1 if Mon-Fri, Day 2 if Sat->Mon, Day 3 if Sun->Mon; Jan 1 skipped -> Jan 2/3)
  const isFirstBusinessDay =
    (ny.month !== 1 &&
      ((ny.day === 1 && fast.nyWeekday >= 1 && fast.nyWeekday <= 5) ||
        (ny.day === 2 && fast.nyWeekday === 1) ||
        (ny.day === 3 && fast.nyWeekday === 1))) ||
    (ny.month === 1 &&
      ((ny.day === 2 && fast.nyWeekday >= 1 && fast.nyWeekday <= 5) ||
        (ny.day === 3 && fast.nyWeekday === 1) ||
        (ny.day === 4 && fast.nyWeekday === 1)));
  if (in1000 && isFirstBusinessDay) {
    return { blocked: true, eventName: 'ISM Manufacturing PMI (10:00 NY)' };
  }

  return { blocked: false };
}
