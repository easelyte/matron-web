/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { SHELL_DESTINATIONS, formatShortcut, type ShellContext, type ShellDestination } from "./shell-shortcuts";

/** A destination's keys where they are shown, for the rail tooltips ("⌥3" in a tab, "⌘3" installed). */
export function destinationShortcutLabel(destination: ShellDestination, { installed, mac }: ShellContext): string {
    const key = String(SHELL_DESTINATIONS.indexOf(destination) + 1);
    return formatShortcut({ mod: installed ? "primary" : "alt", key }, mac);
}

/** The same keys as aria-keyshortcuts spells them: "Alt+3" in a tab, "Meta+3" / "Control+3" installed. */
export function destinationAriaKeyShortcut(destination: ShellDestination, { installed, mac }: ShellContext): string {
    const key = String(SHELL_DESTINATIONS.indexOf(destination) + 1);
    return `${installed ? (mac ? "Meta" : "Control") : "Alt"}+${key}`;
}
