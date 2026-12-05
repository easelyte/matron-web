/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { MatronJournalClient } from "./client";
import { canOpen, NumberHitRow, parseTrackerNumber, useNumberLookup } from "./goto-number";
import { SheetHead, useSheetLifecycle } from "./PinDialogs";
import type { NumberLookup, NumberLookupOutcome } from "./types";
import { useFocusTrap } from "./use-focus-trap";

/**
 * The field answers as it is typed: the row the number names appears under it, and Enter, Go or
 * the row itself opens it. A number nothing carries says so in the same place.
 */
export function GoToNumberDialog({
    client,
    Sheet,
}: {
    client: MatronJournalClient;
    Sheet?: typeof import("./DevicesSettings").DeviceSheet;
}): React.ReactElement {
    const onClose = (): void => client.closeGoToNumber();
    const [text, setText] = useState("");
    // Enter can beat the debounce, and retries a failed lookup: the answer it fetched itself.
    const [asked, setAsked] = useState<{ num: number; outcome: NumberLookupOutcome }>();
    const mountedRef = useSheetLifecycle(onClose);
    const num = parseTrackerNumber(text);
    const typed = useNumberLookup(client, num);
    const outcome = asked && asked.num === num ? asked.outcome : typed;

    const open = (hit: NumberLookup, forNum: number): void => {
        if (canOpen(hit) && client.openNumberHit(hit, forNum)) onClose();
    };

    const go = async (): Promise<void> => {
        if (num === null) return;
        let known = outcome;
        // Go on a failed lookup tries again.
        if (!known || known.status === "failed") {
            known = await client.lookupNumber(num);
            if (!mountedRef.current) return;
            setAsked({ num, outcome: known });
        }
        if (known.status === "found") open(known.hit, num);
    };

    let result: React.ReactNode = null;
    if (num !== null && !outcome) {
        result = (
            <p className="mj_GoToSheet_note" id="mj-goto-message" role="status">
                Looking…
            </p>
        );
    } else if (num !== null && outcome?.status === "none") {
        result = (
            <p className="mj_GoToSheet_note" id="mj-goto-message" role="status">
                Nothing is numbered {num}.
            </p>
        );
    } else if (num !== null && outcome?.status === "failed") {
        result = (
            <p className="mj_UploadConfirm_error" id="mj-goto-message" role="alert">
                Couldn't look up #{num}. Try again in a moment.
            </p>
        );
    } else if (num !== null && outcome?.status === "found") {
        const { hit } = outcome;
        result = canOpen(hit) ? (
            <NumberHitRow hit={hit} num={num} onOpen={() => open(hit, num)} />
        ) : (
            <p className="mj_GoToSheet_note" id="mj-goto-message" role="status">
                #{num} is a milestone, and its mission can't be opened here.
            </p>
        );
    }

    const cancel = (
        <button type="button" onClick={onClose}>
            Cancel
        </button>
    );
    const primary = (
        <button type="submit" className="mj_UploadConfirm_send" disabled={num === null || outcome?.status === "none"}>
            Go
        </button>
    );
    const fields = (
        <>
            <div>
                <label htmlFor="mj-goto-number">Item, mission or project number</label>
                <input
                    id="mj-goto-number"
                    type="text"
                    inputMode="numeric"
                    value={text}
                    maxLength={17}
                    autoFocus={!Sheet}
                    data-autofocus={Sheet ? true : undefined}
                    autoComplete="off"
                    placeholder="#"
                    aria-describedby="mj-goto-result"
                    onChange={(event) => setText(event.target.value)}
                />
            </div>
            <div className="mj_GoToSheet_result" id="mj-goto-result" data-testid="goto-result">
                {result}
            </div>
            <div className="mj_UploadConfirm_actions">
                {Sheet ? (
                    <>
                        {primary}
                        {cancel}
                    </>
                ) : (
                    <>
                        {cancel}
                        {primary}
                    </>
                )}
            </div>
        </>
    );
    if (Sheet) {
        return (
            <Sheet
                id="mj-goto-title"
                title="Go to number"
                look="new"
                className="mj_GoToSheet"
                onClose={onClose}
                onSubmit={() => void go()}
            >
                {fields}
            </Sheet>
        );
    }
    return (
        <CurrentNumberSheet onClose={onClose} onSubmit={() => void go()}>
            {fields}
        </CurrentNumberSheet>
    );
}

function CurrentNumberSheet({
    onClose,
    onSubmit,
    children,
}: {
    onClose: () => void;
    onSubmit: () => void;
    children: React.ReactNode;
}): React.ReactElement {
    const trapRef = useRef<HTMLDivElement>(null);
    useFocusTrap(trapRef);
    return createPortal(
        <div
            ref={trapRef}
            className="mj_UploadConfirm_scrim"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mj-goto-title"
        >
            <form
                className="mj_UploadConfirm mj_NewSessionSheet mj_GoToSheet"
                onSubmit={(event) => {
                    event.preventDefault();
                    onSubmit();
                }}
            >
                <SheetHead id="mj-goto-title" title="Go to number" onClose={onClose} />
                {children}
            </form>
        </div>,
        document.body,
    );
}
