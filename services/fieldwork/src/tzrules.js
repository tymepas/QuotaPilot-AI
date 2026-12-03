'use strict';
/**
 * Local calendar days without Intl.
 *
 * The Gateway's embedded Node.js runtime has no time-zone data for Intl (only UTC resolves),
 * so calendar-day reporting cannot ask the runtime what the local date is. This module holds
 * the CURRENT offset rules of a fixed set of zones (tz database 2026c rules in force for 2025 to
 * 2028) and converts UTC instants to local dates with them. The unit tests compare every zone
 * listed here with the full ICU data of the test runtime at thousands of instants, including
 * every daylight-saving transition from 2025 to 2028.
 *
 * A zone that is accepted for registration (src/timezones.js) but not listed here is reported
 * as UNSUPPORTED: calendar-day buckets are then not produced, never guessed. Historical rules
 * (before 2025) are not modelled. Zones whose rules change within that period (for example
 * America/Vancouver and America/Edmonton in 2026) are deliberately left out.
 *
 * Rule families (all transitions in UTC terms):
 *   EU  last Sunday of March 01:00 UTC  -> last Sunday of October 01:00 UTC, +60 minutes
 *   US  second Sunday of March 02:00 local standard -> first Sunday of November 02:00 local daylight
 *   AU  first Sunday of October 02:00 local standard -> first Sunday of April 03:00 local daylight (southern)
 *   NZ  last Sunday of September 02:00 local standard -> first Sunday of April 03:00 local daylight (southern)
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** [standard offset in minutes east of UTC, rule family] */
const ZONES = Object.freeze({
  UTC: [0, 'NONE'], 'Etc/UTC': [0, 'NONE'], 'Etc/GMT': [0, 'NONE'],
  // Europe (EU rule)
  'Europe/London': [0, 'EU'], 'Europe/Dublin': [0, 'EU'], 'Europe/Lisbon': [0, 'EU'], 'Europe/Guernsey': [0, 'EU'], 'Europe/Jersey': [0, 'EU'],
  'Europe/Isle_of_Man': [0, 'EU'], 'Atlantic/Canary': [0, 'EU'], 'Atlantic/Faroe': [0, 'EU'], 'Atlantic/Faeroe': [0, 'EU'], 'Atlantic/Madeira': [0, 'EU'],
  'Europe/Amsterdam': [60, 'EU'], 'Europe/Andorra': [60, 'EU'], 'Europe/Belgrade': [60, 'EU'], 'Europe/Berlin': [60, 'EU'], 'Europe/Bratislava': [60, 'EU'],
  'Europe/Brussels': [60, 'EU'], 'Europe/Budapest': [60, 'EU'], 'Europe/Busingen': [60, 'EU'], 'Europe/Copenhagen': [60, 'EU'], 'Europe/Gibraltar': [60, 'EU'],
  'Europe/Ljubljana': [60, 'EU'], 'Europe/Luxembourg': [60, 'EU'], 'Europe/Madrid': [60, 'EU'], 'Europe/Malta': [60, 'EU'], 'Europe/Monaco': [60, 'EU'],
  'Europe/Oslo': [60, 'EU'], 'Europe/Paris': [60, 'EU'], 'Europe/Podgorica': [60, 'EU'], 'Europe/Prague': [60, 'EU'], 'Europe/Rome': [60, 'EU'],
  'Europe/San_Marino': [60, 'EU'], 'Europe/Sarajevo': [60, 'EU'], 'Europe/Skopje': [60, 'EU'], 'Europe/Stockholm': [60, 'EU'], 'Europe/Tirane': [60, 'EU'],
  'Europe/Vaduz': [60, 'EU'], 'Europe/Vatican': [60, 'EU'], 'Europe/Vienna': [60, 'EU'], 'Europe/Warsaw': [60, 'EU'], 'Europe/Zagreb': [60, 'EU'],
  'Europe/Zurich': [60, 'EU'], 'Africa/Ceuta': [60, 'EU'], 'Arctic/Longyearbyen': [60, 'EU'],
  'Europe/Athens': [120, 'EU'], 'Europe/Bucharest': [120, 'EU'], 'Europe/Helsinki': [120, 'EU'], 'Europe/Mariehamn': [120, 'EU'], 'Europe/Riga': [120, 'EU'],
  'Europe/Sofia': [120, 'EU'], 'Europe/Tallinn': [120, 'EU'], 'Europe/Vilnius': [120, 'EU'], 'Europe/Kyiv': [120, 'EU'], 'Europe/Kiev': [120, 'EU'],
  'Asia/Nicosia': [120, 'EU'], 'Asia/Famagusta': [120, 'EU'],
  // Europe and western Asia without daylight saving
  'Europe/Istanbul': [180, 'NONE'], 'Europe/Moscow': [180, 'NONE'], 'Europe/Minsk': [180, 'NONE'], 'Europe/Kaliningrad': [120, 'NONE'], 'Europe/Samara': [240, 'NONE'],
  // North America (US rule)
  'America/New_York': [-300, 'US'], 'America/Detroit': [-300, 'US'], 'America/Toronto': [-300, 'US'], 'America/Indiana/Indianapolis': [-300, 'US'],
  'America/Indianapolis': [-300, 'US'], 'America/Kentucky/Louisville': [-300, 'US'], 'America/Louisville': [-300, 'US'], 'America/Nassau': [-300, 'US'],
  'America/Chicago': [-360, 'US'], 'America/Winnipeg': [-360, 'US'], 'America/Matamoros': [-360, 'US'],
  'America/Denver': [-420, 'US'], 'America/Boise': [-420, 'US'], 'America/Ciudad_Juarez': [-420, 'US'],
  'America/Los_Angeles': [-480, 'US'], 'America/Tijuana': [-480, 'US'],
  'America/Anchorage': [-540, 'US'], 'America/Juneau': [-540, 'US'], 'America/Halifax': [-240, 'US'], 'Atlantic/Bermuda': [-240, 'US'],
  'America/St_Johns': [-210, 'US'],
  'America/Phoenix': [-420, 'NONE'], 'America/Regina': [-360, 'NONE'], 'Pacific/Honolulu': [-600, 'NONE'], 'America/Puerto_Rico': [-240, 'NONE'],
  // Latin America (no daylight saving)
  'America/Sao_Paulo': [-180, 'NONE'], 'America/Argentina/Buenos_Aires': [-180, 'NONE'], 'America/Buenos_Aires': [-180, 'NONE'],
  'America/Montevideo': [-180, 'NONE'], 'America/Bogota': [-300, 'NONE'], 'America/Lima': [-300, 'NONE'], 'America/Mexico_City': [-360, 'NONE'],
  'America/Monterrey': [-360, 'NONE'], 'America/Guatemala': [-360, 'NONE'], 'America/Costa_Rica': [-360, 'NONE'], 'America/Panama': [-300, 'NONE'],
  'America/Caracas': [-240, 'NONE'], 'America/La_Paz': [-240, 'NONE'], 'America/Guayaquil': [-300, 'NONE'],
  // Africa (no daylight saving)
  'Africa/Johannesburg': [120, 'NONE'], 'Africa/Lagos': [60, 'NONE'], 'Africa/Nairobi': [180, 'NONE'], 'Africa/Accra': [0, 'NONE'], 'Africa/Abidjan': [0, 'NONE'],
  'Africa/Algiers': [60, 'NONE'], 'Africa/Tunis': [60, 'NONE'], 'Africa/Addis_Ababa': [180, 'NONE'], 'Africa/Kampala': [180, 'NONE'],
  'Africa/Dar_es_Salaam': [180, 'NONE'], 'Africa/Kinshasa': [60, 'NONE'], 'Africa/Luanda': [60, 'NONE'], 'Africa/Harare': [120, 'NONE'],
  'Africa/Lusaka': [120, 'NONE'], 'Africa/Maputo': [120, 'NONE'], 'Africa/Kigali': [120, 'NONE'],
  // Asia (no daylight saving)
  'Asia/Dubai': [240, 'NONE'], 'Asia/Muscat': [240, 'NONE'], 'Asia/Riyadh': [180, 'NONE'], 'Asia/Qatar': [180, 'NONE'], 'Asia/Bahrain': [180, 'NONE'],
  'Asia/Kuwait': [180, 'NONE'], 'Asia/Baghdad': [180, 'NONE'], 'Asia/Tehran': [210, 'NONE'], 'Asia/Karachi': [300, 'NONE'], 'Asia/Tashkent': [300, 'NONE'],
  'Asia/Kolkata': [330, 'NONE'], 'Asia/Calcutta': [330, 'NONE'], 'Asia/Colombo': [330, 'NONE'], 'Asia/Kathmandu': [345, 'NONE'], 'Asia/Katmandu': [345, 'NONE'],
  'Asia/Dhaka': [360, 'NONE'], 'Asia/Yangon': [390, 'NONE'], 'Asia/Rangoon': [390, 'NONE'], 'Asia/Bangkok': [420, 'NONE'], 'Asia/Jakarta': [420, 'NONE'],
  'Asia/Ho_Chi_Minh': [420, 'NONE'], 'Asia/Saigon': [420, 'NONE'], 'Asia/Phnom_Penh': [420, 'NONE'], 'Asia/Vientiane': [420, 'NONE'],
  'Asia/Shanghai': [480, 'NONE'], 'Asia/Hong_Kong': [480, 'NONE'], 'Asia/Macau': [480, 'NONE'], 'Asia/Taipei': [480, 'NONE'], 'Asia/Singapore': [480, 'NONE'],
  'Asia/Kuala_Lumpur': [480, 'NONE'], 'Asia/Manila': [480, 'NONE'], 'Asia/Makassar': [480, 'NONE'], 'Asia/Tokyo': [540, 'NONE'], 'Asia/Seoul': [540, 'NONE'],
  'Asia/Jayapura': [540, 'NONE'],
  // Australia and the Pacific
  'Australia/Sydney': [600, 'AU'], 'Australia/Melbourne': [600, 'AU'], 'Australia/Hobart': [600, 'AU'], 'Australia/Adelaide': [570, 'AU'],
  'Australia/Broken_Hill': [570, 'AU'], 'Australia/Brisbane': [600, 'NONE'], 'Australia/Lindeman': [600, 'NONE'], 'Australia/Perth': [480, 'NONE'],
  'Australia/Darwin': [570, 'NONE'], 'Pacific/Auckland': [720, 'NZ'], 'Pacific/Guam': [600, 'NONE'], 'Pacific/Port_Moresby': [600, 'NONE'],
});

/** Day of month of the nth (1-based) given weekday (0 = Sunday) of a month (0-based); n = -1 for the last. */
function nthWeekday(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  }
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const last = new Date(Date.UTC(year, month, lastDay)).getUTCDay();
  return lastDay - ((last - weekday + 7) % 7);
}

/** UTC instant of a local wall-clock time, given the offset (minutes) that applies at that wall time. */
const wallToUtc = (year, month, day, hour, offsetMinutes) => Date.UTC(year, month, day, hour) - offsetMinutes * MINUTE_MS;

/** True when daylight saving is in effect at a UTC instant under a rule family. */
function inDaylightTime(rule, std, ms) {
  const year = new Date(ms).getUTCFullYear();
  switch (rule) {
    case 'EU': {
      const start = Date.UTC(year, 2, nthWeekday(year, 2, 0, -1), 1);
      const end = Date.UTC(year, 9, nthWeekday(year, 9, 0, -1), 1);
      return ms >= start && ms < end;
    }
    case 'US': {
      const start = wallToUtc(year, 2, nthWeekday(year, 2, 0, 2), 2, std);
      const end = wallToUtc(year, 10, nthWeekday(year, 10, 0, 1), 2, std + 60);
      return ms >= start && ms < end;
    }
    case 'AU': {
      const end = wallToUtc(year, 3, nthWeekday(year, 3, 0, 1), 3, std + 60);
      const start = wallToUtc(year, 9, nthWeekday(year, 9, 0, 1), 2, std);
      return ms < end || ms >= start;
    }
    case 'NZ': {
      const end = wallToUtc(year, 3, nthWeekday(year, 3, 0, 1), 3, std + 60);
      const start = wallToUtc(year, 8, nthWeekday(year, 8, 0, -1), 2, std);
      return ms < end || ms >= start;
    }
    default:
      return false;
  }
}

/** The instants the rules are verified for: 2025-01-01T00:00Z (inclusive) to 2029-01-01T00:00Z (exclusive). */
const SUPPORTED_FROM_MS = Date.UTC(2025, 0, 1);
const SUPPORTED_UNTIL_MS = Date.UTC(2029, 0, 1);

/** Raised instead of returning an offset that has not been verified. */
class TimezoneRangeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TimezoneRangeError';
  }
}

/** True when local calendar days can be calculated for this zone. */
function isSupportedZone(zone) {
  return typeof zone === 'string' && Object.prototype.hasOwnProperty.call(ZONES, zone);
}

/** True when an instant falls in the verified range. */
const isSupportedInstant = (ms) => Number.isFinite(ms) && ms >= SUPPORTED_FROM_MS && ms < SUPPORTED_UNTIL_MS;

/** Offset from UTC in minutes at a UTC instant. Throws for an unsupported zone or an instant outside the verified range: never a guessed offset. */
function offsetMinutes(zone, ms) {
  if (!isSupportedZone(zone)) throw new TimezoneRangeError(`Time zone ${zone} has no offset rules here.`);
  if (!isSupportedInstant(ms)) throw new TimezoneRangeError(`${Number.isFinite(ms) ? new Date(ms).toISOString() : 'An invalid instant'} is outside the verified range of the time-zone rules (2025 to 2028).`);
  const [std, rule] = ZONES[zone];
  return std + (inDaylightTime(rule, std, ms) ? 60 : 0);
}

/** Local calendar date (YYYY-MM-DD) of a UTC instant. */
function localDate(zone, ms) {
  return new Date(ms + offsetMinutes(zone, ms) * MINUTE_MS).toISOString().slice(0, 10);
}

/** Local wall-clock time (YYYY-MM-DDTHH:MM) of a UTC instant, with its offset. */
function localDateTime(zone, ms) {
  const offset = offsetMinutes(zone, ms);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return { local: new Date(ms + offset * MINUTE_MS).toISOString().slice(0, 16), offset: `${sign}${hh}:${mm}` };
}

/** UTC instant of local midnight at the start of a local date (YYYY-MM-DD). */
function startOfLocalDay(zone, date) {
  const wall = Date.parse(`${date}T00:00:00Z`);
  // Two passes: the offset at the guess decides the instant, which is then checked again.
  let guess = wall - offsetMinutes(zone, wall) * MINUTE_MS;
  guess = wall - offsetMinutes(zone, guess) * MINUTE_MS;
  return guess;
}

/** The next local date after a date (YYYY-MM-DD). */
const nextDate = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** Length of a local day in hours: 24, or 23 / 25 on a daylight-saving transition day. */
function localDayLengthHours(zone, date) {
  return Math.round((startOfLocalDay(zone, nextDate(date)) - startOfLocalDay(zone, date)) / HOUR_MS);
}

/** Whole local calendar days from date a to date b (b - a). */
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

module.exports = {
  ZONES, SUPPORTED_FROM_MS, SUPPORTED_UNTIL_MS, TimezoneRangeError, isSupportedInstant, isSupportedZone, offsetMinutes, localDate, localDateTime, startOfLocalDay, nextDate, localDayLengthHours, daysBetween,
};
