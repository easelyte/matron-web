/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** What the choice between two versions says, for a line and for the title alike. `who` is empty for nobody known. */
export function otherVersion(what: "line" | "title", who = "", gone = false) {
    const it = what === "line" ? "this line" : "the title";
    return {
        says:
            who === "You"
                ? `You ${gone ? "removed" : "changed"} ${it} elsewhere`
                : `${who || "Someone"} ${gone ? `removed ${it}` : `changed ${it} too`}`,
        // A person's name takes the ending; "Priya's agent" or nobody in particular does not.
        use: who && who !== "You" && !/\s/.test(who) ? `Use ${who}’s` : "Use the other",
    };
}
