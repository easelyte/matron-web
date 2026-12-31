/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { JournalApiError } from "../../api";

export const editNotAllowed = "You can comment on this document, not change it.";
const refusals: Record<string, string> = {
    private_address: "Remove the private link or file path from your text.",
    edit_not_allowed: editNotAllowed,
    not_editable: "This document can't be edited here. You can comment on it.",
    share_paused: "Sharing is paused.",
    hidden_characters: "Your text holds invisible characters. Paste it as plain text.",
};

/** Why a changed document was not saved, in words for its writer. `owner` where it belongs to somebody else. */
export function editFailure(failure: unknown, owner?: string) {
    const { code = "", status = 0 } = failure instanceof JournalApiError ? failure : {};
    const kept = "Couldn’t save the document. Your text is still here.";
    /** The reader may no longer change it. */
    const closed = status === 404 || code === "edit_not_allowed" || code === "not_editable";
    const locked = code === "locked_text" && !!owner;
    const away = !!owner && (status === 503 || failure instanceof TypeError);
    const text = closed
        ? (refusals[code] ?? kept)
        : locked
          ? `This part holds a hidden private link, so only ${owner} can change it. You can comment on it.`
          : status === 413
            ? owner
                ? "The document is too long. Hidden links count too."
                : "The document is too long. The limit is 48 KB."
            : status === 423
              ? refusals.share_paused
              : (refusals[code] ??
                (away ? `${owner}'s server can't be reached right now. Your text is still here.` : kept));
    return {
        text,
        closed,
        locked,
        stale: code === "stale_version",
        /** Nothing is wrong with the text: the same request can work later. */
        passing: !refusals[code] && (status === 0 || status === 429 || status >= 500),
    };
}
