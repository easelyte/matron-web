/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useState } from "react";
import { browserRestartCommand, browserToolsState } from "../../browser-tools";
import type { MatronJournalClient } from "../../client";
import type { ClientState, Conversation } from "../../types";
import { PillButton, Sheet } from "../primitives/primitives";

export function BrowserRestartSheet({
    client,
    state,
    conversation,
    onDone,
}: {
    client: MatronJournalClient;
    state: ClientState;
    conversation: Conversation;
    onDone: () => void;
}): React.ReactElement {
    const idle =
        browserToolsState(state.events, conversation.session_state === "running", state.sessionStatus?.extras) ===
        "idle";
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    return (
        <Sheet
            confirmation
            busy={busy}
            title="Enable browser tools?"
            onClose={onDone}
            footer={
                <>
                    <PillButton variant="outline" disabled={busy} onClick={onDone}>
                        Cancel
                    </PillButton>
                    <PillButton
                        disabled={busy || !idle}
                        onClick={async () => {
                            setBusy(true);
                            setError(false);
                            const ok = await client
                                .sendMessage(browserRestartCommand(state.sessionStatus?.extras), conversation.id)
                                .catch(() => false);
                            setBusy(false);
                            if (ok) onDone();
                            else setError(true);
                        }}
                    >
                        Restart and enable
                    </PillButton>
                </>
            }
        >
            <p className="mn_SheetText mn_BrowserRestartText">
                This chat restarts to load them. Its history is kept. Browser tools use about 400 MB on the box while
                they are on.
            </p>
            {error && (
                <p role="alert" className="mn_SheetError">
                    Could not restart the chat. Try again.
                </p>
            )}
        </Sheet>
    );
}
