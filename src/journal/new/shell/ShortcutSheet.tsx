/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * The shortcut list ("?"): every shell shortcut with its keys in the installed app window and in
 * a browser tab, side by side, so the reader sees which keys work where. A modal dialog: focus is
 * trapped inside, Esc or the scrim closes it, and focus goes back to where it was.
 */

import React, { useId, useRef } from "react";
import { createPortal } from "react-dom";

import { CloseIcon } from "../../icons";
import { isMacPlatform } from "../../jump-to-message";
import { lookAttribute } from "../../look";
import { useFocusTrap } from "../../use-focus-trap";
import { formatShortcut, SHELL_SHORTCUTS, type ShortcutKeys } from "./shell-shortcuts";
import "./shortcut-sheet.pcss";

function Keys({ keys, mac }: { keys: ShortcutKeys | null; mac: boolean }): React.ReactElement {
    if (!keys)
        return (
            <span className="mn_ShortcutSheet_none" aria-label="Not available">
                —
            </span>
        );
    return <kbd className="mn_ShortcutSheet_keys">{formatShortcut(keys, mac)}</kbd>;
}

export function ShortcutSheet({
    onClose,
    mac = isMacPlatform(),
}: {
    onClose: () => void;
    /** ⌘/⌥/⇧ on a Mac, Ctrl/Alt/Shift elsewhere. Read from the platform by default. */
    mac?: boolean;
}): React.ReactElement {
    const scrim = useRef<HTMLDivElement>(null);
    const titleId = useId();
    useFocusTrap(scrim);
    const alt = mac ? "Option" : "Alt";
    return createPortal(
        <div
            {...lookAttribute("new")}
            ref={scrim}
            className="mn_ShortcutSheet_scrim"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onKeyDown={(event) => {
                if (event.key === "Escape") {
                    event.stopPropagation();
                    onClose();
                }
            }}
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div className="mn_ShortcutSheet">
                <header className="mn_ShortcutSheet_header">
                    <h2 id={titleId} className="mn_ShortcutSheet_title">
                        Keyboard shortcuts
                    </h2>
                    <button type="button" className="mn_ShortcutSheet_close" aria-label="Close" onClick={onClose}>
                        <CloseIcon />
                    </button>
                </header>
                <div className="mn_ShortcutSheet_body">
                    <table className="mn_ShortcutSheet_table">
                        <thead>
                            <tr>
                                <th scope="col">Action</th>
                                <th scope="col">App window</th>
                                <th scope="col">Browser tab</th>
                            </tr>
                        </thead>
                        <tbody>
                            {SHELL_SHORTCUTS.map((row) => (
                                <tr key={row.action}>
                                    <th scope="row">{row.action}</th>
                                    <td>
                                        <Keys keys={row.app} mac={mac} />
                                    </td>
                                    <td>
                                        <Keys keys={row.tab} mac={mac} />
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <ul className="mn_ShortcutSheet_notes">
                        <li>New session: use the New session button in a browser tab.</li>
                        <li>Back and Forward in a browser tab are the browser&rsquo;s own.</li>
                        <li>
                            On Linux, Chrome and Firefox switch tabs with Alt+1 to 8; Matron takes those keys while it
                            has focus.
                        </li>
                        <li>{alt}+digit does nothing while you type in a text field.</li>
                    </ul>
                </div>
            </div>
        </div>,
        document.body,
    );
}
