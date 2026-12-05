/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The connection warning in the new Chats look: the same message and Reconnect button as the
 * current banner, shown as a glass toast. The shell decides when it shows (see ConnectionBanner).
 */

import React from "react";
import { PrototypeIcon } from "../prototype-icon";

import { Toast } from "../primitives/primitives";

export function ConnectionToast({
    connection,
    error,
    onReconnect,
}: {
    connection: "offline" | "connecting";
    error?: string;
    onReconnect: () => void;
}): React.ReactElement {
    return (
        <Toast
            tone={connection === "offline" ? "failed" : "working"}
            placement="bottom"
            icon={
                connection === "offline" ? (
                    <PrototypeIcon name="wifix" className="mn_StatusGlyph mn_StatusGlyph_failed" />
                ) : undefined
            }
            action={{ label: "Reconnect", onSelect: onReconnect }}
        >
            <span title={error}>{connection === "offline" ? "Offline" : "Reconnecting…"}</span>
        </Toast>
    );
}
