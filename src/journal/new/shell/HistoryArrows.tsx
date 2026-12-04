/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * Back and Forward for the new app frame's installed window (design shell spec SH-8). A browser
 * tab has the browser's own buttons, so these show only in the installed app window, where
 * there are none; they walk the same browser history.
 */

import React from "react";

import { ChevronLeftIcon, ChevronRightIcon } from "../../icons";

export interface HistoryArrowControls {
    canBack: boolean;
    canForward: boolean;
    back(): void;
    forward(): void;
}

export function HistoryArrows({ controls }: { controls: HistoryArrowControls }): React.ReactElement {
    return (
        <span className="mn_ShellHistory" role="group" aria-label="History">
            <button
                type="button"
                className="mn_ShellHistory_button"
                aria-label="Back"
                disabled={!controls.canBack}
                onClick={controls.back}
            >
                <ChevronLeftIcon aria-hidden="true" />
            </button>
            <button
                type="button"
                className="mn_ShellHistory_button"
                aria-label="Forward"
                disabled={!controls.canForward}
                onClick={controls.forward}
            >
                <ChevronRightIcon aria-hidden="true" />
            </button>
        </span>
    );
}

/** The page shown when an address names something that cannot be shown here (SH-14). */
export function AddressNotFound({ onHome }: { onHome: () => void }): React.ReactElement {
    return (
        <div className="mn_ShellNotFound" role="main" aria-labelledby="mn-shell-not-found">
            <h1 id="mn-shell-not-found" className="mn_ShellNotFound_title">
                Nothing to show at this address
            </h1>
            <p className="mn_ShellNotFound_text">It may have been removed, or it belongs to someone else.</p>
            <button type="button" className="mn_ShellNotFound_home" onClick={onHome}>
                Go to For you
            </button>
        </div>
    );
}
