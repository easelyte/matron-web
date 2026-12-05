/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import type { BotCommand } from "./slash-palette";

/** The same command row in the inline suggestions and the shortcut palette. */
export function SlashPaletteRow({
    command,
    ...props
}: React.ComponentPropsWithRef<"div"> & { command: BotCommand }): React.ReactElement {
    return (
        <div {...props}>
            <span className="mj_SlashPalette_trigger">{command.trigger}</span>
            {command.argHint && <span className="mj_SlashPalette_argHint">{command.argHint}</span>}
            <span className="mj_SlashPalette_summary">{command.summary}</span>
        </div>
    );
}
