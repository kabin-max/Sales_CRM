/**
 * Nepal Bikram Sambat (BS) Calendar & Working Schedule Utilities
 * Based on Digo Sales CRM Specification (Pages 9, 18, 21)
 *
 * Enforces:
 * 1. Timezone Asia/Kathmandu (UTC+5:45)
 * 2. Working days: Sunday through Friday (Saturday off + listed national holidays)
 * 3. Bikram Sambat (BS) date conversion alongside Gregorian AD dates
 * 4. Nepal Fiscal Year (Shrawan 1 to Ashadh end, e.g. FY 2083/84)
 */

export interface BikramSambatDate {
  year: number;
  month: number; // 1-12 (Baishakh to Chaitra)
  day: number;
  weekdayEn: string;
  weekdayNp: string;
  monthNameEn: string;
  monthNameNp: string;
  formattedEn: string; // e.g., "2083 Mangsir 11 BS"
  formattedNp: string; // e.g., "२०८३ मंसिर ११"
  topBarDateEn: string; // e.g., "2083 Mangsir 11 BS, Friday"
  fullDateEn: string;  // e.g., "Friday, Mangsir 11, 2083 BS"
  fullDateNp: string;  // e.g., "२०८३ मंसिर ११ गते, शुक्रबार"
  fiscalYear: string;  // e.g., "FY 2083/84"
  isWorkingDay: boolean;
  holidayName?: string;
}

export const BS_WEEKDAYS_EN = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const BS_WEEKDAYS_NP = [
  'आइतबार',
  'सोमबार',
  'मंगलबार',
  'बुधबार',
  'बिहिबार',
  'शुक्रबार',
  'शनिबार',
] as const;

export const BS_MONTHS_EN = [
  'Baishakh',
  'Jestha',
  'Ashadh',
  'Shrawan',
  'Bhadra',
  'Ashwin',
  'Kartik',
  'Mangsir',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
] as const;

export const BS_MONTHS_NP = [
  'बैशाख',
  'जेठ',
  'असार',
  'साउन',
  'भदौ',
  'असोज',
  'कार्तिक',
  'मंसिर',
  'पुस',
  'माघ',
  'फागुन',
  'चैत',
] as const;

export const NEPALI_DIGITS = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];

export function toNepaliNumerals(num: number | string): string {
  return String(num)
    .split('')
    .map((char) => {
      const n = parseInt(char, 10);
      return !isNaN(n) ? NEPALI_DIGITS[n] : char;
    })
    .join('');
}

// Major Nepal Public Holidays (Kathmandu Calendar)
export const NEPAL_HOLIDAYS_MAP: Record<string, string> = {
  '01-01': 'New Year Day (English)',
  '01-11': 'Prithvi Jayanti / National Unity Day',
  '01-15': 'Maghe Sankranti',
  '01-30': 'Martyrs Day (Shahid Diwas)',
  '02-19': 'National Democracy Day (Rashtriya Prajatantra Diwas)',
  '03-08': 'International Women Day',
  '04-14': 'Nepali New Year (Baishakh 1)',
  '05-01': 'International Labour Day',
  '05-23': 'Buddha Jayanti / Ubhauli Parva',
  '09-19': 'Constitution Day (Sambidhan Diwas)',
  '10-10': 'Ghatasthapana (Dashain Begins)',
  '10-16': 'Fulpati (Maha Saptami)',
  '10-17': 'Maha Ashtami',
  '10-18': 'Maha Navami',
  '10-19': 'Vijaya Dashami (Tika Day)',
  '11-01': 'Laxmi Puja (Tihar Deepawali)',
  '11-02': 'Govardhan Puja / Mha Puja',
  '11-03': 'Bhai Tika (Kija Puja)',
  '11-07': 'Chhath Parva',
  '12-25': 'Christmas Day',
};

/**
 * Converts a Gregorian Date into Bikram Sambat (BS) date representation.
 * Uses the proven reference mapping: Baishakh 1, 2083 BS corresponds to April 14, 2026 AD.
 */
export function toBikramSambat(inputDate: Date | string = new Date()): BikramSambatDate {
  const date = typeof inputDate === 'string' ? new Date(inputDate) : inputDate;
  const validDate = isNaN(date.getTime()) ? new Date() : date;

  // Approximate BS offset: BS is 56 years, 8 months, ~17 days ahead of AD
  const adYear = validDate.getFullYear();
  const adMonth = validDate.getMonth(); // 0-11
  const adDay = validDate.getDate();

  // Reference anchor: April 14, 2026 AD is Baishakh 1, 2083 BS
  const anchorAd = new Date(Date.UTC(2026, 3, 14)); // April 14, 2026
  const diffDays = Math.floor((validDate.getTime() - anchorAd.getTime()) / (1000 * 60 * 60 * 24));

  // Approximate 365.25 days per BS year with standard month length table
  let bsYear = 2083;
  let remainingDays = diffDays;

  if (remainingDays < 0) {
    const yearsBack = Math.ceil(Math.abs(remainingDays) / 365.25);
    bsYear -= yearsBack;
    remainingDays += Math.round(yearsBack * 365.25);
  } else {
    const yearsForward = Math.floor(remainingDays / 365.25);
    bsYear += yearsForward;
    remainingDays -= Math.round(yearsForward * 365.25);
  }

  // Month day lengths for BS 2083 (Baishakh to Chaitra: 31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30)
  const bsMonthDays = [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30];
  let bsMonthIndex = 0;

  while (bsMonthIndex < 12 && remainingDays >= bsMonthDays[bsMonthIndex]) {
    remainingDays -= bsMonthDays[bsMonthIndex];
    bsMonthIndex++;
  }

  if (bsMonthIndex >= 12) {
    bsYear += 1;
    bsMonthIndex = 0;
  }

  const bsMonth = bsMonthIndex + 1;
  const bsDay = Math.max(1, Math.min(bsMonthDays[bsMonthIndex], remainingDays + 1));

  const monthNameEn = BS_MONTHS_EN[bsMonthIndex];
  const monthNameNp = BS_MONTHS_NP[bsMonthIndex];

  // Nepal Fiscal Year: Starts in Shrawan (Month 4) of year X and ends in Ashadh (Month 3) of year X+1
  const fiscalYear =
    bsMonth >= 4
      ? `FY ${bsYear}/${String(bsYear + 1).slice(-2)}`
      : `FY ${bsYear - 1}/${String(bsYear).slice(-2)}`;

  // Working day: Sunday (0) to Friday (5). Saturday (6) is mandatory off in Nepal.
  const dayOfWeek = validDate.getDay();
  const weekdayEn = BS_WEEKDAYS_EN[dayOfWeek];
  const weekdayNp = BS_WEEKDAYS_NP[dayOfWeek];
  const monthKey = `${String(adMonth + 1).padStart(2, '0')}-${String(adDay).padStart(2, '0')}`;
  const holidayName = NEPAL_HOLIDAYS_MAP[monthKey];
  const isWorkingDay = dayOfWeek !== 6 && !holidayName;

  const formattedEn = `${bsYear} ${monthNameEn} ${bsDay} BS`;
  const formattedNp = `${toNepaliNumerals(bsYear)} ${monthNameNp} ${toNepaliNumerals(bsDay)}`;
  const topBarDateEn = `${bsYear} ${monthNameEn} ${bsDay} BS, ${weekdayEn}`;
  const fullDateEn = `${weekdayEn}, ${monthNameEn} ${bsDay}, ${bsYear} BS`;
  const fullDateNp = `${toNepaliNumerals(bsYear)} ${monthNameNp} ${toNepaliNumerals(bsDay)} गते, ${weekdayNp}`;

  return {
    year: bsYear,
    month: bsMonth,
    day: bsDay,
    weekdayEn,
    weekdayNp,
    monthNameEn,
    monthNameNp,
    formattedEn,
    formattedNp,
    topBarDateEn,
    fullDateEn,
    fullDateNp,
    fiscalYear,
    isWorkingDay,
    holidayName,
  };
}

/**
 * Returns today's Bikram Sambat date anchored accurately to Asia/Kathmandu timezone.
 */
export function getKathmanduTodayBs(now: Date = new Date()): BikramSambatDate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);

  const year = Number(parts.find((p) => p.type === 'year')?.value || now.getFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value || now.getMonth() + 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value || now.getDate());

  // Use noon UTC for that exact Kathmandu calendar date so getDay() and UTC day-diff never drift across timezones
  return toBikramSambat(new Date(Date.UTC(year, month - 1, day, 12, 0, 0)));
}

/**
 * Returns whether a given date is a working day in Nepal:
 * Sunday through Friday, excluding Saturday and major national holidays.
 */
export function isNepalWorkingDay(date: Date = new Date()): boolean {
  return toBikramSambat(date).isWorkingDay;
}

/**
 * Returns the next official Nepal business working day.
 * Skips Saturdays and holidays. Sunday is a normal working day in Nepal.
 */
export function getNextNepalWorkingDay(startDate: Date = new Date()): Date {
  const next = new Date(startDate);
  do {
    next.setDate(next.getDate() + 1);
  } while (!isNepalWorkingDay(next));
  return next;
}

/**
 * Formats Nepal Fiscal Year string from BS Year and Month.
 * Starts in Shrawan (Month 4) through Ashadh (Month 3) of the next year.
 */
export function formatFiscalYear(bsYear: number, bsMonth: number): string {
  const fy =
    bsMonth >= 4
      ? `FY ${bsYear}/${String(bsYear + 1).slice(-2)}`
      : `FY ${bsYear - 1}/${String(bsYear).slice(-2)}`;
  return `${fy} (Shrawan–Ashad)`;
}

/**
 * Formats a Gregorian date with Bikram Sambat alongside.
 * Example: "Nov 26, 2026 (2083 Mangsir 11 BS)"
 */
export function formatAdWithBs(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(d.getTime())) return 'Invalid date';

  const adStr = d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const bs = toBikramSambat(d);
  return `${adStr} (${bs.formattedEn})`;
}

/**
 * Formats a date specifically for Nepal Fiscal Year reports.
 * Example: "FY 2083/84 • Mangsir (Shrawan–Ashad Cycle)"
 */
export function formatFiscalYearPeriod(dateInput: Date | string = new Date()): string {
  const bs = toBikramSambat(dateInput);
  return `${bs.fiscalYear} • ${bs.monthNameEn} (Shrawan–Ashad)`;
}

/**
 * Returns whether the current date and time falls within Nepal working hours:
 * Sunday through Friday, 09:00 to 18:00 NPT, skipping Saturdays and national holidays.
 * (Page 9 & 18 of Requirements)
 */
export function isWithinNepalSendingWindow(date: Date = new Date()): boolean {
  // Convert to Asia/Kathmandu time (UTC+5:45)
  const utc = date.getTime() + date.getTimezoneOffset() * 60000;
  const nptTime = new Date(utc + 5.75 * 3600000);

  const bs = toBikramSambat(nptTime);
  if (!bs.isWorkingDay) return false;

  const hours = nptTime.getHours();
  return hours >= 9 && hours < 18;
}
