/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Shared Intl.DateTimeFormat instances. Building a formatter loads locale data and costs far
 * more than formatting with one, and the sidebar and transcript format a timestamp per row on
 * every render, so constructing one per call dominated rendering with many rows on screen.
 * `toLocaleDateString`/`toLocaleTimeString` with options build one per call too.
 *
 * A formatter fixes the time zone when it is built, so the key carries the current zone: the UTC
 * offset, read on every call, and the zone's name, normally re-read once a minute because reading
 * it builds a formatter. After the machine's zone changes (travel, a DST switch) the next call, or
 * one within the minute when the new zone has the same offset, builds a fresh formatter.
 */

const cache = new Map<string, Intl.DateTimeFormat>();
const ZONE_RECHECK_MS = 60_000;
let zone = { name: "", checkedAt: -Infinity };

/** Read afresh for each send. A missing or invalid zone must never prevent delivery. */
export function deviceTimeZone(): string | undefined {
    try {
        const name = new Intl.DateTimeFormat().resolvedOptions().timeZone;
        return isValidZone(name) ? name : undefined;
    } catch {
        return undefined;
    }
}

export function isValidZone(name: unknown): name is string {
    if (typeof name !== "string" || name.length > 64 || /^[+-]/.test(name) || !/[a-z]/i.test(name)) return false;
    try {
        new Intl.DateTimeFormat(undefined, { timeZone: name });
        return true;
    } catch {
        return false;
    }
}

export function deviceZoneKey(refresh = false): string {
    const now = Date.now();
    if (refresh || now - zone.checkedAt >= ZONE_RECHECK_MS || now < zone.checkedAt) {
        zone = { name: deviceTimeZone() ?? "", checkedAt: now };
    }
    return zone.name + "|" + new Date().getTimezoneOffset();
}

/** A cached `new Intl.DateTimeFormat(locale, options)`. */
export function dateTimeFormat(locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    const key = `${locale ?? ""}|${deviceZoneKey()}|${JSON.stringify(options)}`;
    let format = cache.get(key);
    if (!format) {
        format = new Intl.DateTimeFormat(locale, options);
        cache.set(key, format);
    }
    return format;
}

/** A timestamp's clock time in the user's locale, e.g. "3:00 PM". */
export function formatClockTime(timestamp: number, locale?: string): string {
    return dateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(timestamp);
}

/** A timestamp's day and month in the user's locale, e.g. "7 Nov". */
export function formatShortDate(timestamp: number): string {
    return dateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(timestamp));
}
