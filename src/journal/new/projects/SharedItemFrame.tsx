/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * What stands around an item on a shared mission until it can be shown, and when it cannot: apart
 * from the item page (SharedItemPage.tsx), so Projects does not load the item detail for a list.
 */

import React from "react";

import { ChevronLeftIcon } from "../../icons";
import { ItemSkin } from "../../tracker/ItemSkin";
import { DetailBack } from "../shell/BackHistory";

/** The share ended, or the item is no longer part of it. */
export function SharedGone({
    owner,
    onBack,
    backRef,
}: {
    owner: string;
    onBack: () => void;
    backRef?: React.Ref<HTMLButtonElement>;
}): React.ReactElement {
    return (
        <div className="mj_TrackerEmpty mn_SharedGone" role="alert">
            <p className="mj_TrackerEmpty_title">Not available any more</p>
            <p>{owner} doesn't share this with you now.</p>
            <button type="button" className="mj_TrackerTextButton" onClick={onBack} ref={backRef}>
                Back
            </button>
        </div>
    );
}

export function SharedItemLoading(): React.ReactElement {
    return (
        <div className="mj_TrackerEmpty" role="status">
            <p className="mj_TrackerEmpty_title">Loading…</p>
        </div>
    );
}

/** The item detail's own head with only the way back, over what there is to say. */
export function focusSharedBack(element: HTMLDivElement | null): void {
    if (document.activeElement === document.body)
        element?.querySelector<HTMLElement>(".mj_TrackerBack")?.focus({ preventScroll: true });
}

export function SharedItemFrame({
    onBack,
    back = "Mission",
    children,
}: {
    onBack: () => void;
    back?: string;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <div className="mn_SharedItem" ref={focusSharedBack}>
            <ItemSkin>
                <div className="mj_TrackerDetail">
                    <div className="mj_TrackerDetail_head">
                        <DetailBack
                            className="mj_TrackerBack mj_TrackerBack_labelled"
                            aria-label={`Back to ${back}`}
                            onClick={onBack}
                        >
                            <ChevronLeftIcon />
                            <span className="mj_TrackerBack_text">{back}</span>
                        </DetailBack>
                    </div>
                    {children}
                </div>
            </ItemSkin>
        </div>
    );
}
