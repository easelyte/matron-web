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

/** The new look's attribute for a row or card's root where the variant is `new`, else nothing. */
export function useVariantLook(): { "data-look"?: "new" } {
    return useContext(DetailVariantContext) === "new" ? { "data-look": "new" } : {};
}

/** The letter in an author's avatar: the first letter or digit of the name, upper-cased. */
export function avatarInitial(name: string | null | undefined): string {
    const match = /[\p{L}\p{N}]/u.exec(name ?? "");
    return match ? match[0].toUpperCase() : "·";
}
