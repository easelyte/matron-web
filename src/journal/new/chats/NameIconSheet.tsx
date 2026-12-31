/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * "Name and icon": the user's own name and emoji for a chat. Other people never see them; the
 * user's own agents see those of a pinned chat. The chat keeps the title its agent gave it, which
 * comes back when the name is cleared.
 */

import React, { useState } from "react";

import type { MatronJournalClient } from "../../client";
import { CoordinatorAvatar } from "../../CoordinatorAvatar";
import { CloseIcon } from "../../icons";
import { clampPinLabel, PIN_LABEL_MAX } from "../../pins";
import type { ChatLabel, Conversation } from "../../types";
import { EmojiPicker } from "../coordinator/EmojiPicker";
import { PillButton, Sheet } from "../primitives/primitives";
import { CoordinatorIcon } from "../shell/rail-icons";
import { chatRowTitle } from "./titles";

export function NameIconSheet({
    client,
    conversation,
    coordinator,
    onClose,
}: {
    client: MatronJournalClient;
    conversation: Conversation;
    coordinator: boolean;
    onClose: () => void;
}): React.ReactElement {
    // What the chat had when the sheet opened: a save sends only the parts changed here.
    const [was] = useState(() => ({ label: conversation.own_name ?? "", emoji: conversation.own_icon ?? "" }));
    const [name, setName] = useState(was.label);
    const [emoji, setEmoji] = useState(was.emoji);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const label = clampPinLabel(name);
    const change: Partial<ChatLabel> = {
        ...(label !== was.label && { label }),
        ...(emoji !== was.emoji && { emoji }),
    };
    const changed = Object.keys(change).length > 0;
    const automatic = chatRowTitle({ ...conversation, own_name: "" }, undefined, coordinator);

    const save = async (): Promise<void> => {
        if (busy || !changed) return;
        setBusy(true);
        setError(undefined);
        const failure = await client.saveChatLabel(conversation.id, change);
        setBusy(false);
        if (failure) setError(failure);
        else onClose();
    };

    const robot = coordinator ? <CoordinatorAvatar picture client={client} fallback={CoordinatorIcon} /> : undefined;
    return (
        <Sheet
            confirmation
            busy={busy}
            title="Name and icon"
            onClose={onClose}
            footer={
                <>
                    <PillButton variant="outline" onClick={onClose} disabled={busy}>
                        Cancel
                    </PillButton>
                    <PillButton disabled={busy || !changed} onClick={() => void save()}>
                        {busy ? "Saving…" : "Save"}
                    </PillButton>
                </>
            }
        >
            <label className="mn_Field">
                <span className="mn_Field_label">Name (optional)</span>
                <input
                    className="mn_Field_input mn_Field_input_line"
                    value={name}
                    disabled={busy}
                    maxLength={PIN_LABEL_MAX}
                    placeholder={coordinator ? "Coordinator" : "Automatic title"}
                    autoComplete="off"
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter") void save();
                    }}
                />
                {was.label && !coordinator && <span className="mn_Field_label mn_Field_was">was: {automatic}</span>}
            </label>
            <div className="mn_Field" role="group" aria-label="Icon">
                <span className="mn_Field_label">Icon</span>
                <EmojiPicker
                    emoji={emoji}
                    none={{ face: robot ?? <CloseIcon />, label: coordinator ? "Use the robot" : "No icon" }}
                    tile={emoji || robot || "+"}
                    onPick={setEmoji}
                />
            </div>
            {error && (
                <p className="mn_SheetError" role="alert">
                    {error}
                </p>
            )}
        </Sheet>
    );
}
