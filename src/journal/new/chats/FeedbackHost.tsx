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
    show,
}: {
    client: MatronJournalClient;
    state: ClientState;
    feedback?: Feedback;
    show: (feedback: Feedback | undefined) => void;
}): React.ReactElement {
    const event = state.feedback;
    useEffect(() => {
        if (!event) return;
        const undo = event.undoArchive;
        show({
            message: event.message,
            undo: undo
                ? () => {
                      if (client.getSnapshot().archivedIds.has(undo.id)) client.unarchiveConversation(undo.id);
                  }
                : undefined,
        });
    }, [client, event, show]);
    useEffect(() => {
        if (state.controlError) show({ message: state.controlError, failed: true });
    }, [state.controlError, state.controlErrorSeq, show]);
    useEffect(() => {
        if (state.connectionError && state.connection === "online")
            show({ message: state.connectionError, failed: true });
    }, [state.connectionError, state.connectionErrorSeq, state.connection, show]);

    return feedback ? <FeedbackToast feedback={feedback} onExpire={() => show(undefined)} /> : <></>;
}
