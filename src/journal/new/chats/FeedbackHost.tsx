/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect } from "react";

import type { MatronJournalClient } from "../../client";
import { type Feedback } from "../../feedback";
import type { ClientState } from "../../types";
import { FeedbackToast } from "../primitives/primitives";

/** One ordinary notice at a time, including ones whose originating row has disappeared. */
export function FeedbackHost({
    client,
    state,
    feedback,
    composerVisible = false,
    show,
}: {
    client: MatronJournalClient;
    state: ClientState;
    feedback?: Feedback;
    composerVisible?: boolean;
    show: (feedback: Feedback | undefined) => void;
}): React.ReactElement {
    const event = state.feedback;
    useEffect(() => {
        if (!event) return;
        switch (event.kind) {
            case "archived":
                show({
                    message: event.message ?? "Archived. It is under Archived now.",
                    undo: () => {
                        if (client.getSnapshot().archivedIds.has(event.id)) client.unarchiveConversation(event.id);
                    },
                });
                break;
            case "pinNamed":
                show({ message: `Pinned as “${event.label}”` });
                break;
            default:
                show({
                    message: {
                        pinned: "Pinned",
                        unpinned: "Unpinned",
                        pinUpdated: "Pin updated",
                        pinMoved: "Pin moved",
                        unarchived: "Unarchived",
                        googleConnected: "Google is connected. Open the document to share it.",
                        googleReturned: "Couldn’t confirm the Google sign-in. Open the document to check.",
                    }[event.kind],
                });
        }
    }, [client, event, show]);
    useEffect(() => {
        if (state.controlError) show({ message: state.controlError, failed: true });
    }, [state.controlError, state.controlErrorSeq, show]);
    useEffect(() => {
        if (!composerVisible && state.connectionError && state.connection === "online")
            show({ message: state.connectionError, failed: true });
    }, [state.connectionError, state.connectionErrorSeq, state.connection, composerVisible, show]);

    return feedback ? <FeedbackToast feedback={feedback} onExpire={() => show(undefined)} /> : <></>;
}
