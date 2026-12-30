/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { createContext, useContext } from "react";

import { useChatsLookOn } from "./chats-look";

export type Feedback =
    | { message: string; failed?: boolean; undo?: () => void; operationSeq?: number }
    | { copyOk: boolean }
    | { sendFailure: "message" | "attachments" };
export const FeedbackContext = createContext<((feedback: Feedback) => void) | undefined>(undefined);

/** Undefined in the current look: callers keep their existing inline feedback. */
export function useFeedback(enabled?: boolean): ((feedback: Feedback) => void) | undefined {
    const chatsOn = useChatsLookOn();
    const show = useContext(FeedbackContext);
    return (enabled ?? chatsOn) ? show : undefined;
}

export function copyFeedback(ok: boolean): Feedback {
    return { copyOk: ok };
}
