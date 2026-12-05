/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Which markup the item detail draws. The new For you provides `new` around the detail it shows,
 * which adds the parts its design needs (the field table, author avatars, the reply placeholder
 * naming the agent) and sends its reply on Enter as the chat composer does; the current look sends
 * on Cmd/Ctrl+Enter. Otherwise the detail behaves the same in both. With the new tasks look on
 * (../tasks-look.ts) the tracker and the chat's task sidebar provide `new` too, for the detail and
 * for the item rows, the inbox and the briefing card, which then carry the new look's attribute
 * that the look's styles are scoped under.
 */

import { createContext, useContext } from "react";

export type DetailVariant = "current" | "new";

export const DetailVariantContext = createContext<DetailVariant>("current");

export function useDetailVariant(): DetailVariant {
    return useContext(DetailVariantContext);
}

/**
 * True inside the new tasks look's detail (ItemSkin.tsx), which drops two parts For you's detail
 * keeps: the kind word next to the number (its glyph says it) and the origin row in the field
 * table. It keeps the installed window's Back and Forward in its head on a phone, as For you's
 * does, since the tracker's top bar gives way to the detail's head there.
 */
export const TasksDetailContext = createContext(false);

/** The new look's attribute for a row or card's root where the variant is `new`, else nothing. */
export function useVariantLook(): { "data-look"?: "new" } {
    return useContext(DetailVariantContext) === "new" ? { "data-look": "new" } : {};
}

/** The letter in an author's avatar: the first letter or digit of the name, upper-cased. */
export function avatarInitial(name: string | null | undefined): string {
    const match = /[\p{L}\p{N}]/u.exec(name ?? "");
    return match ? match[0].toUpperCase() : "·";
}

/**
 * The new look's age words (FD-1, FD-5), the same steps as a For you row's age (FY-7): "14 min",
 * "3 h", "2 d", or "just now" under a minute. `ago` says whether " ago" follows (the header drops
 * it on a phone).
 */
export function detailAge(ms: number | null | undefined, now: number = Date.now()): { age: string; ago: boolean } {
    if (ms == null || !Number.isFinite(ms) || ms <= 0) return { age: "", ago: false };
    const minutes = Math.floor(Math.max(0, now - ms) / 60_000);
    if (minutes < 1) return { age: "just now", ago: false };
    if (minutes < 60) return { age: `${minutes} min`, ago: true };
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return { age: `${hours} h`, ago: true };
    return { age: `${Math.floor(hours / 24)} d`, ago: true };
}

/** "14 min ago" as one string, for an author line. */
export function detailAgeText(ms: number | null | undefined, now?: number): string {
    const { age, ago } = detailAge(ms, now);
    return ago ? `${age} ago` : age;
}

/** The status a new-look pill is tinted with (FD-2). */
export type DetailStatus = "needs-you" | "working" | "done" | "open";
