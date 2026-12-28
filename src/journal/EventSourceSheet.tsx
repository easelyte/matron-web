/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useRef } from "react";
import { copyText } from "./clipboard";
import { copyFeedback, useFeedback } from "./feedback";
import { ClipboardIcon, CloseIcon, CodeBracketsIcon } from "./icons";
import { lookAttribute } from "./look";
import type { JournalEvent } from "./types";
import "./event-source-sheet.pcss";
import "./new/chats/event-source.pcss";

export function EventSourceSheet({
    event,
    newLook,
    opener,
    onClose,
}: {
    event: JournalEvent;
    newLook: boolean;
    opener: HTMLElement | null;
    onClose: () => void;
}): React.ReactElement {
    const feedback = useFeedback();
    const sheetRef = useRef<HTMLDivElement>(null);
    const doneRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        doneRef.current?.focus();
        return () => {
            if (opener?.isConnected) opener.focus();
        };
    }, [opener]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent): void => {
            if (event.key === "Escape") {
                onClose();
                return;
            }
            if (event.key !== "Tab") return;
            const focusable = [...(sheetRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
            if (focusable.length === 0) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (
                event.shiftKey &&
                (document.activeElement === first || !sheetRef.current?.contains(document.activeElement))
            ) {
                event.preventDefault();
                last.focus();
            } else if (
                !event.shiftKey &&
                (document.activeElement === last || !sheetRef.current?.contains(document.activeElement))
            ) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [onClose]);

    const json = JSON.stringify(event, null, 2);
    // §10.8: the footer states the payload size so a clipped body is detectable. Byte size
    // (not code-unit length) — matches what the operator would see on the wire.
    const byteSize = typeof Blob === "function" ? new Blob([json]).size : json.length;
    return (
        <div
            className={`mj_EventSource_scrim${newLook ? " mn_Sheet_scrim" : ""}`}
            {...(newLook ? lookAttribute("new") : {})}
            role="dialog"
            aria-modal="true"
            aria-label="Event source"
            onClick={onClose}
        >
            <div
                ref={sheetRef}
                className={`mj_EventSource${newLook ? " mn_Sheet" : ""}`}
                onClick={(clickEvent) => clickEvent.stopPropagation()}
            >
                {newLook && <div className="mj_EventSource_grab" aria-hidden="true" />}
                <header className={`mj_EventSource_header${newLook ? " mn_Sheet_header" : ""}`}>
                    <CodeBracketsIcon className="mj_EventSource_headerIcon" aria-hidden />
                    <h2 className={newLook ? "mn_Sheet_title" : undefined}>Event source</h2>
                    <span className="mj_EventSource_typeChip">{event.type}</span>
                    <span className="mj_EventSource_headerSpacer" />
                    <button
                        type="button"
                        className={`mj_EventSource_close${newLook ? " mn_Sheet_close" : ""}`}
                        aria-label="Close"
                        title="Close"
                        onClick={onClose}
                    >
                        <CloseIcon aria-hidden />
                    </button>
                </header>
                <div className={`mj_EventSource_body${newLook ? " mn_Sheet_body" : ""}`}>
                    {/* §10.8: lift the scalar fields the operator scans for OUT of the blob into a
                        labelled meta grid, so reading JSON to find a timestamp isn't the task. */}
                    <div className="mj_EventSource_meta">
                        <span className="mj_EventSource_metaCell">
                            <span className="mj_EventSource_metaLabel">seq</span>
                            <span className="mj_EventSource_metaValue">{event.seq}</span>
                        </span>
                        <span className="mj_EventSource_metaCell">
                            <span className="mj_EventSource_metaLabel">sender</span>
                            <span className="mj_EventSource_metaValue">{event.sender}</span>
                        </span>
                        <span className="mj_EventSource_metaCell">
                            <span className="mj_EventSource_metaLabel">timestamp</span>
                            <span className="mj_EventSource_metaValue">{formatEventTimestamp(event.ts)}</span>
                        </span>
                        <span className="mj_EventSource_metaCell">
                            <span className="mj_EventSource_metaLabel">convo</span>
                            <span
                                className="mj_EventSource_metaValue mj_EventSource_metaValue_trunc"
                                title={event.convo_id}
                            >
                                {event.convo_id}
                            </span>
                        </span>
                    </div>
                    <pre className="mj_EventSource_json">{json}</pre>
                </div>
                <div className={`mj_EventSource_footer${newLook ? " mn_Sheet_footer" : ""}`}>
                    <span className="mj_EventSource_note">Read-only · {byteSize} bytes</span>
                    <button type="button" className="mj_Btn mj_EventSource_secondary" onClick={onClose}>
                        Close
                    </button>
                    <button
                        type="button"
                        className="mj_Btn mj_Btn_primary mj_EventSource_copy"
                        ref={doneRef}
                        onClick={() => void copyText(json).then((ok) => feedback?.(copyFeedback(ok)))}
                    >
                        <ClipboardIcon aria-hidden />
                        Copy JSON
                    </button>
                </div>
            </div>
        </div>
    );
}

// Event-source timestamp cell — a clock time with milliseconds (HH:MM:SS.mmm), lifted out
// of the JSON blob per §10.8. Local time; the raw epoch stays visible in the blob below.
function formatEventTimestamp(ts: number): string {
    if (!Number.isFinite(ts)) return String(ts);
    const date = new Date(ts);
    if (Number.isNaN(date.getTime())) return String(ts);
    const pad = (value: number, width = 2): string => String(value).padStart(width, "0");
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}
