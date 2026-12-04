/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The new shell's keyboard shortcuts. One table for every app; which keys reach it depends on
 * where the web app runs. ⌘ on a Mac, Ctrl elsewhere ("primary" below).
 *
 *   action                  installed window   browser tab
 *   destination 1 … 9       ⌘1 … ⌘9            ⌥1 … ⌥9 (Alt off a Mac)
 *   Search                  ⌘K                 ⌘K
 *   Go to a number          ⌘J                 ⌘J
 *   Find in this chat       ⌘F                 ⌘F
 *   Search all chats        ⇧⌘F                ⇧⌘F
 *   Jump to my last message ⇧⌘U                ⇧⌘U
 *   New session             ⌘N                 none: the browser keeps ⌘N (Chrome never passes it on)
 *   Back / Forward          ⌘[ / ⌘]            none: the browser's own Back and Forward
 *   Settings                ⌘,                 none: the browser keeps ⌘,
 *   Shortcut list           ?                  ?
 *
 * In a tab the browser keeps ⌘1 … ⌘9 (its tab switching), so destinations move to Alt. Alt and
 * Option digits match the physical key (KeyboardEvent.code, Digit1 … Digit9), not the character:
 * Option+digit types a symbol on a Mac (¡, ™, £). They do nothing while focus is in a text field,
 * so typing those symbols still works, and fire everywhere else.
 *
 * Known tradeoff: Chrome and Firefox on Linux switch browser tabs with Alt+1 … Alt+8, and Matron
 * takes those keys while it has focus. One rule on every platform wins over a Linux-only key set.
 *
 * The other keys fire from a text field too, as the Mac's menu key equivalents do, except ⇧⌘U
 * off a Mac (Ctrl+Shift+U types a Unicode character in a Linux text field) and "?", which is a
 * character there. Nothing fires while a modal dialog is up, on key repeat, or mid IME composition.
 */

import { useEffect, useRef } from "react";

import { isMacPlatform, modalDialogOpen } from "../../jump-to-message";
import { isTextField } from "../../shortcuts";

/** Destinations in digit order: the first five as the Mac's View menu, then the rail's own order. */
export const SHELL_DESTINATIONS = ["coordinator", "projects", "forYou", "chats", "memories", "ops"] as const;
export type ShellDestination = (typeof SHELL_DESTINATIONS)[number];

export const DESTINATION_LABEL: Record<ShellDestination, string> = {
    coordinator: "Coordinator",
    projects: "Projects",
    forYou: "For you",
    chats: "Chats",
    memories: "Memories",
    ops: "Ops",
};

export type ShellCommand =
    | { kind: "destination"; n: number; destination: ShellDestination }
    | { kind: "search" }
    | { kind: "gotoNumber" }
    | { kind: "findInChat" }
    | { kind: "searchAll" }
    | { kind: "newSession" }
    | { kind: "jumpToMine" }
    | { kind: "back" }
    | { kind: "forward" }
    | { kind: "settings" }
    | { kind: "showShortcuts" };

export type ShellCommandKind = ShellCommand["kind"];

export interface ShellContext {
    /** The installed app window (display-mode standalone), not a browser tab. */
    installed: boolean;
    /** ⌘ and ⌥ on a Mac; Ctrl and Alt elsewhere. */
    mac: boolean;
}

export type ShellKey = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

/** True in the installed app window: display-mode standalone, or iOS Safari's home-screen app. */
export function isInstalledWindow(): boolean {
    if (typeof window === "undefined") return false;
    const standalone =
        typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches;
    return standalone || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** The destination for a physical digit key (Digit1 … Digit9), or null for an unused digit. */
function destinationFor(code: string): ShellCommand | null {
    const match = /^Digit([1-9])$/.exec(code);
    if (!match) return null;
    const n = Number(match[1]);
    const destination = SHELL_DESTINATIONS[n - 1];
    return destination ? { kind: "destination", n, destination } : null;
}

/**
 * The shell command a keystroke names, or null. Reads the keys only: whether the focus is in a
 * text field (which turns off Alt digits, "?" and, off a Mac, ⇧⌘U) is the caller's to check;
 * useShellShortcuts does.
 */
export function matchShellShortcut(event: ShellKey, { installed, mac }: ShellContext): ShellCommand | null {
    const { metaKey, ctrlKey, altKey, shiftKey } = event;
    if (event.key === "?" && !metaKey && !ctrlKey && !altKey) return { kind: "showShortcuts" };

    if (altKey) {
        // Alt (Option) plus a digit, in a tab only; by physical key, since Option+1 types "¡".
        if (installed || metaKey || ctrlKey || shiftKey) return null;
        return destinationFor(event.code);
    }

    const primary = mac ? metaKey && !ctrlKey : ctrlKey && !metaKey;
    if (!primary) return null;
    const key = event.key.toLowerCase();
    if (shiftKey) {
        if (key === "f") return { kind: "searchAll" };
        if (key === "u") return { kind: "jumpToMine" };
        return null;
    }
    if (key === "k") return { kind: "search" };
    if (key === "j") return { kind: "gotoNumber" };
    if (key === "f") return { kind: "findInChat" };
    // The rest belong to the browser in a tab: its tab switching, history, new window, settings.
    if (!installed) return null;
    if (key === "n") return { kind: "newSession" };
    if (key === "[") return { kind: "back" };
    if (key === "]") return { kind: "forward" };
    if (key === ",") return { kind: "settings" };
    return destinationFor(event.code);
}

// ── Labels ──

/** Keys as data: `mod` is ⌘/Ctrl ("primary"), ⌥/Alt ("alt") or none. */
export interface ShortcutKeys {
    mod: "primary" | "alt" | "none";
    shift?: boolean;
    key: string;
}

/** "⇧⌘F" / "⌥1" on a Mac; "Ctrl+Shift+F" / "Alt+1" elsewhere. */
export function formatShortcut({ mod, shift = false, key }: ShortcutKeys, mac: boolean): string {
    const upper = key.toUpperCase();
    if (mac) return `${shift ? "⇧" : ""}${mod === "primary" ? "⌘" : mod === "alt" ? "⌥" : ""}${upper}`;
    const parts = [mod === "primary" ? "Ctrl" : mod === "alt" ? "Alt" : null, shift ? "Shift" : null, upper];
    return parts.filter(Boolean).join("+");
}

export interface ShortcutRow {
    action: string;
    /** Keys in the installed window and in a browser tab; null where the context has none. */
    app: ShortcutKeys | null;
    tab: ShortcutKeys | null;
}

const primary = (key: string, shift = false): ShortcutKeys => ({ mod: "primary", shift, key });

/** The shortcut list, in the order the sheet shows it. */
export const SHELL_SHORTCUTS: readonly ShortcutRow[] = [
    ...SHELL_DESTINATIONS.map((destination, index) => ({
        action: DESTINATION_LABEL[destination],
        app: primary(String(index + 1)),
        tab: { mod: "alt", key: String(index + 1) } as ShortcutKeys,
    })),
    { action: "Search", app: primary("k"), tab: primary("k") },
    { action: "Go to a number", app: primary("j"), tab: primary("j") },
    { action: "Find in this chat", app: primary("f"), tab: primary("f") },
    { action: "Search all chats", app: primary("f", true), tab: primary("f", true) },
    { action: "New session", app: primary("n"), tab: null },
    { action: "Jump to my last message", app: primary("u", true), tab: primary("u", true) },
    { action: "Back", app: primary("["), tab: null },
    { action: "Forward", app: primary("]"), tab: null },
    { action: "Settings", app: primary(","), tab: null },
    { action: "Keyboard shortcuts", app: { mod: "none", key: "?" }, tab: { mod: "none", key: "?" } },
];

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

// ── Binding ──

/** One handler per command; a command without one is left to the browser (no preventDefault). */
export type ShellShortcutHandlers = {
    destination?: (destination: ShellDestination, n: number) => void;
} & Partial<Record<Exclude<ShellCommandKind, "destination">, () => void>>;

export interface ShellShortcutOptions {
    /** False while a modal holds the app: no shortcut fires. Default true. */
    enabled?: boolean;
    /** Overrides for tests; read on every keystroke otherwise. */
    installed?: boolean;
    mac?: boolean;
}

/** Focus in an input, textarea or contenteditable (jsdom has no isContentEditable, so ask the DOM too). */
function inTextField(target: EventTarget | null): boolean {
    if (isTextField(target)) return true;
    return target instanceof Element && target.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/** Binds the shell's shortcuts with one document keydown listener while mounted and enabled. */
export function useShellShortcuts(handlers: ShellShortcutHandlers, options: ShellShortcutOptions = {}): void {
    const handlersRef = useRef(handlers);
    handlersRef.current = handlers;
    const optionsRef = useRef(options);
    optionsRef.current = options;
    const enabled = options.enabled ?? true;
    useEffect(() => {
        if (!enabled) return undefined;
        const onKeyDown = (event: KeyboardEvent): void => {
            // keyCode 229: a key the IME is still holding (Safari sets it without isComposing).
            if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
            const { installed = isInstalledWindow(), mac = isMacPlatform() } = optionsRef.current;
            const command = matchShellShortcut(event, { installed, mac });
            if (!command) return;
            const fieldOnly =
                command.kind === "showShortcuts" ||
                (command.kind === "destination" && event.altKey) ||
                (command.kind === "jumpToMine" && !mac);
            if (fieldOnly && inTextField(event.target)) return;
            // Another sheet or dialog is up: it owns the keyboard.
            if (modalDialogOpen()) return;
            const current = handlersRef.current;
            const handler =
                command.kind === "destination"
                    ? current.destination && (() => current.destination?.(command.destination, command.n))
                    : current[command.kind];
            if (!handler) return;
            event.preventDefault();
            // A held key repeats: one press, one action, but the repeats stay ours, not the browser's.
            if (event.repeat) return;
            handler();
        };
        document.addEventListener("keydown", onKeyDown);
        return () => document.removeEventListener("keydown", onKeyDown);
    }, [enabled]);
}
