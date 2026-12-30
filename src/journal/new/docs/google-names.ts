/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { cleanPeopleChatText } from "../../clean-text";

/** "maya@bloom.example" is Maya; an address whose first part isn't a name stays an address. */
export function personName(email: string) {
    const name = /^(\p{L}{2,})@/u.exec(email)?.[1];
    if (name) return name[0].toLocaleUpperCase() + name.slice(1);
    return email.length > 32 ? email.slice(0, 31) + "…" : email;
}

/** A name from outside, on one line whatever is in it. */
export const oneLine = (name: string) => cleanPeopleChatText(name).replace(/\s+/g, " ").trim();

/** The same, inside a sentence: letters that read the other way can't move the words around it. */
export const isolated = (name: string) => `\u2068${oneLine(name)}\u2069`;
/** The letter that stands for a name. */
export const initial = (name: string) => Array.from(oneLine(name))[0]?.toLocaleUpperCase();
