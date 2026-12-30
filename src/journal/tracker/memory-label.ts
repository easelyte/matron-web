/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { MemoryType } from "../types";

export function memoryTypeLabel(type: MemoryType): string {
    switch (type) {
        case "user":
            return "About you";
        case "feedback":
            return "How to work";
        case "project":
            return "Project";
        case "reference":
            return "Reference";
        default:
            return type;
    }
}
