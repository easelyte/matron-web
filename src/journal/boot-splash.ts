/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/** Notify the initial HTML once the first real app screen commits. */
export function dismissBootSplash(): void {
    window.dispatchEvent(new Event("boot-ready"));
}
