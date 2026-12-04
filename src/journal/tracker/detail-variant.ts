/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Which markup the item detail draws. `current` everywhere today. The new For you provides `new`
 * around the detail it shows, which adds the parts its design needs (the field table, author
 * avatars, the reply placeholder naming the agent) and sends its reply on Enter as the chat composer
 * does; the current look sends on Cmd/Ctrl+Enter. Otherwise the detail behaves the same in both.
 */

import { createContext, useContext } from "react";

export type DetailVariant = "current" | "new";

export const DetailVariantContext = createContext<DetailVariant>("current");

export function useDetailVariant(): DetailVariant {
    return useContext(DetailVariantContext);
}

/** The letter in an author's avatar: the first letter or digit of the name, upper-cased. */
export function avatarInitial(name: string | null | undefined): string {
    const match = /[\p{L}\p{N}]/u.exec(name ?? "");
    return match ? match[0].toUpperCase() : "·";
}
