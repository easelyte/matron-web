/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { RefObject } from "react";

/** The chat's message box, while a message can be written in it. */
export function composer(host?: RefObject<HTMLElement | null>) {
    return host?.current?.querySelector<HTMLTextAreaElement>("textarea.mj_ComposerInput_input:enabled:not([readonly])");
}
