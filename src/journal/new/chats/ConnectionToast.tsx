/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

import type { ClientState } from "../../types";

/** Place the warning inside the chat only when that chat is the main surface. */
export function connectionInChat(
    state: ClientState,
    addressNotFound: boolean,
    channelsOn: boolean,
    channelChat: boolean,
): boolean {
    return Boolean(
        state.selectedConversationId &&
        !addressNotFound &&
        !state.trackerView?.open &&
        !state.opsView?.open &&
        (!(channelsOn && state.channelsView?.open) || channelChat),
    );
}

/** An in-flow warning strip, above the chat timeline (B29/C28). */
export function ConnectionToast({
    connection,
    error,
}: {
    connection: "offline" | "connecting";
    error?: string;
}): React.ReactElement {
    const offline = connection === "offline";
    return (
        <div
            data-look="new"
            className={`mn_ConnectionStrip mn_ConnectionStrip_${connection}`}
            role={offline ? "alert" : "status"}
            title={error}
        >
            {offline && (
                <>
                    <svg
                        aria-hidden="true"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="M4 9.5a12 12 0 0 1 16 0M7 13a8 8 0 0 1 10 0" />
                        <circle cx="12" cy="17" r="1" fill="currentColor" stroke="none" />
                        <path d="M4 4l16 16" />
                    </svg>
                    <b>Offline.</b>{" "}
                </>
            )}
            Reconnecting…
        </div>
    );
}
