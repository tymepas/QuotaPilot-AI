import { describe, expect, it } from 'vitest';
import tz from '../src/tzrules.js';
import timezones from '../src/timezones.js';

/**
 * The backend converts UTC to local calendar days with its own rule table, because the Gateway's
 * runtime has no Intl time-zone data. These tests run in a Node.js that HAS full ICU data and
 * compare the two, so a rule that drifts from the tz database fails here.
 */
const formatters = new Map();
function intlLocal(zone, ms) {
  if (!formatters.has(zone)) {
    formatters.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
  }
  const fmt = formatters.get(zone);
  const p = Object.fromEntries(fmt.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

describe('local time rules', () => {
  const zones = Object.keys(tz.ZONES);

  it('agree with the ICU time-zone data for every supported zone from 2025 to 2028', { timeout: 60_000 }, () => {
    const start = Date.UTC(2025, 0, 1);
    const end = Date.UTC(2029, 0, 1);
    const mismatches = [];
    for (const zone of zones) {
      for (let ms = start; ms < end; ms += 7 * 3600000 + 13 * 60000) {
        if (intlLocal(zone, ms) !== tz.localDateTime(zone, ms).local) { mismatches.push(`${zone} ${new Date(ms).toISOString()}`); break; }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('agree with ICU one minute either side of every daylight-saving transition', { timeout: 60_000 }, () => {
    const mismatches = [];
    for (const zone of zones) {
      // Up to the last full hour of the verified range: the instant 2029-01-01T00:00Z is outside it.
      for (let ms = Date.UTC(2025, 0, 1); ms + 3600000 < Date.UTC(2029, 0, 1); ms += 3600000) {
        if (tz.offsetMinutes(zone, ms) !== tz.offsetMinutes(zone, ms + 3600000)) {
          for (const probe of [ms + 3600000 - 60000, ms + 3600000, ms + 3600000 + 60000]) {
            if (intlLocal(zone, probe) !== tz.localDateTime(zone, probe).local) mismatches.push(`${zone} ${new Date(probe).toISOString()}`);
          }
        }
      }
    }
    expect(mismatches).toEqual([]);
  });

  it('cover every zone used by the synthetic projects, and only zones that registration accepts', () => {
    for (const zone of ['Europe/London', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'America/Chicago', 'America/Sao_Paulo', 'Asia/Dubai', 'Australia/Sydney']) {
      expect(tz.isSupportedZone(zone)).toBe(true);
    }
    for (const zone of zones) expect(timezones.isKnownTimezone(zone), zone).toBe(true);
  });

  it('leave out zones whose rules change within the supported period, instead of guessing', () => {
    expect(tz.isSupportedZone('America/Vancouver')).toBe(false);
    expect(tz.isSupportedZone('America/Edmonton')).toBe(false);
    expect(tz.isSupportedZone('Africa/Casablanca')).toBe(false);
    expect(() => tz.offsetMinutes('Africa/Casablanca', Date.UTC(2026, 0, 1))).toThrow();
  });

  it('refuse instants outside the verified range 2025-2028, for every zone', () => {
    for (const ms of [Date.UTC(2024, 11, 31, 23, 59), Date.UTC(2029, 0, 1), Number.NaN]) {
      expect(tz.isSupportedInstant(ms)).toBe(false);
      expect(() => tz.offsetMinutes('Europe/London', ms)).toThrow(tz.TimezoneRangeError);
      expect(() => tz.localDate('UTC', ms)).toThrow(tz.TimezoneRangeError);
    }
    expect(tz.offsetMinutes('Europe/London', Date.UTC(2025, 0, 1))).toBe(0);
    expect(tz.offsetMinutes('Australia/Sydney', Date.UTC(2028, 11, 31, 23, 59))).toBe(660);
  });

  it('give 23- and 25-hour local days on the transition days, and 24 hours otherwise', () => {
    expect(tz.localDayLengthHours('Europe/London', '2026-03-29')).toBe(23);
    expect(tz.localDayLengthHours('Europe/London', '2026-10-25')).toBe(25);
    expect(tz.localDayLengthHours('Europe/London', '2026-12-03')).toBe(24);
    expect(tz.localDayLengthHours('America/New_York', '2026-03-08')).toBe(23);
    expect(tz.localDayLengthHours('America/New_York', '2026-11-01')).toBe(25);
    expect(tz.localDayLengthHours('Australia/Sydney', '2026-04-05')).toBe(25);
    expect(tz.localDayLengthHours('Australia/Sydney', '2026-10-04')).toBe(23);
    expect(tz.localDayLengthHours('Asia/Kolkata', '2026-03-29')).toBe(24);
  });

  it('place local midnight correctly, including half-hour and quarter-hour offsets', () => {
    expect(new Date(tz.startOfLocalDay('Asia/Kolkata', '2026-12-03')).toISOString()).toBe('2026-12-02T18:30:00.000Z');
    expect(new Date(tz.startOfLocalDay('Asia/Kathmandu', '2026-12-03')).toISOString()).toBe('2026-12-02T18:15:00.000Z');
    expect(new Date(tz.startOfLocalDay('Europe/London', '2026-03-30')).toISOString()).toBe('2026-03-29T23:00:00.000Z');
    expect(new Date(tz.startOfLocalDay('America/New_York', '2026-11-02')).toISOString()).toBe('2026-11-02T05:00:00.000Z');
    expect(tz.localDate('Australia/Sydney', Date.parse('2026-11-23T22:00:00Z'))).toBe('2026-11-24');
    expect(tz.localDateTime('America/St_Johns', Date.parse('2026-12-03T09:00:00Z'))).toEqual({ local: '2026-12-03T05:30', offset: '-03:30' });
  });
});
