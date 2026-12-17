/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState } from "react";

import { QueuedReplyButtons, useHoldExpired } from "./QueuedReplyControls";
import type { ReleasedAction } from "./queued-release";

export default function QueuedChatEditor({
    original,
    deadline,
    writable,
    pending,
    resolution,
    onSave,
    onCancel,
}: {
    original: string;
    deadline: number;
    writable: boolean;
    pending: boolean;
    resolution?: ReleasedAction;
    onSave: (text: string) => void;
    onCancel: () => void;
}): React.ReactElement {
    const [text, setText] = useState(original);
    const [minutes] = useState(() => Math.max(1, Math.ceil((deadline - Date.now()) / 60_000)));
    const expired = useHoldExpired(deadline);
    const canSave = writable && !expired && !resolution && !!text.trim();
    return (
        <div className="mj_PromptText">
            <div role="status">
                {expired || resolution
                    ? "The hold ended. Your edit is still here."
                    : `Held while you edit. The original can be sent after ${minutes} min.`}
            </div>
            <textarea
                autoFocus
                aria-label="Edit queued message"
                value={text}
                disabled={pending}
                onChange={(event) => setText(event.target.value)}
            />
            {!pending && (
                <QueuedReplyButtons
                    actions={[
                        ...(canSave ? [{ id: "edit_save" as const, label: "Save edit", intent: "primary" }] : []),
                        { id: "edit_cancel", label: "Cancel edit", intent: "neutral" },
                    ]}
                    onAction={(choice) =>
                        choice === "edit_save" && text.trim() !== original.trim() ? onSave(text.trim()) : onCancel()
                    }
                />
            )}
        </div>
    );
}
