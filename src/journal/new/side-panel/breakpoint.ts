/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export const NARROW_PANEL_QUERY = "(width < 1000px)";

export function belowSidePanelWidth(): boolean {
    return window.matchMedia?.(NARROW_PANEL_QUERY).matches ?? window.innerWidth < 1000;
}
