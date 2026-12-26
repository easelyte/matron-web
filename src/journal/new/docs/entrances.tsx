/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "react";

import { formatClockTime } from "../../date-format";
import { ChevronRightIcon, FileIcon } from "../../icons";
import { useDismissablePopover } from "../../use-dismissable-popover";
import { ChatDocsContext, type ChatDocs } from "./context";
import type { DocSummary } from "./source";

import "./docs-entrances.pcss";

export function DocRow({
    doc,
    menu,
    card,
    onOpen,
    agent,
}: {
    doc: DocSummary;
    agent?: string;
    menu?: boolean;
    card?: boolean;
    onOpen: (trigger: HTMLButtonElement) => void;
}) {
    return (
        <button
            type="button"
            className={`mn_DocRow${card ? " mn_DocCard" : ""}`}
            role={menu ? "menuitem" : undefined}
            tabIndex={menu ? -1 : undefined}
            onClick={(event) => onOpen(event.currentTarget)}
        >
            <span className="mn_DocIcon">
                <FileIcon aria-hidden />
            </span>
            <span className="mn_DocRow_text">
                <strong>{doc.title}</strong>
                <small>
                    v{doc.version} · {agent ?? "Agent"} · {formatClockTime(doc.updated_at)}
                </small>
            </span>
            <ChevronRightIcon aria-hidden />
        </button>
    );
}

export function DocsHeader({ fit }: { fit?: { hidden?: boolean; "data-header-item"?: string } }) {
    const docs = useContext(ChatDocsContext);
    const [open, setOpen] = useState(false);
    const opener = useRef<HTMLButtonElement>(null);
    const panel = useRef<HTMLDivElement>(null);
    const id = useId();
    const available = Boolean(docs?.documents.length) && fit?.hidden !== true;
    const visible = available && open;
    const dismiss = useCallback(() => setOpen(false), []);
    useDismissablePopover(visible, dismiss, { openerRef: opener, panelRef: panel });
    useLayoutEffect(() => {
        if (available || !open) return;
        setOpen(false);
        opener.current
            ?.closest(".mj_ChatHeader")
            ?.querySelector<HTMLElement>(".mj_HeaderOverflowTrigger")
            ?.focus({ preventScroll: true });
    }, [available, open]);
    useLayoutEffect(() => {
        if (visible) (panel.current?.querySelector("button") ?? panel.current)?.focus({ preventScroll: true });
    }, [visible]);
    if (!docs) return null;

    if (!docs.documents.length)
        return docs.source.status === "failed" ? (
            <button type="button" onClick={docs.source.retry}>
                Docs unavailable · Retry
            </button>
        ) : docs.source.status ? (
            <small role="status">Loading docs…</small>
        ) : null;
    return (
        <div
            className="mn_DocsHeader"
            {...fit}
            onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
            }}
        >
            <button
                ref={opener}
                className="mj_IconButton mn_DocsTrigger"
                type="button"
                aria-label={`Docs, ${docs.documents.length} in this chat`}
                aria-expanded={visible}
                aria-haspopup="menu"
                aria-controls={visible ? id : undefined}
                onClick={() => setOpen(!open)}
            >
                <FileIcon aria-hidden />
                <span className="mn_DocsCount" aria-hidden="true">
                    {docs.documents.length}
                </span>
            </button>
            {visible && (
                <div
                    ref={panel}
                    id={id}
                    role="menu"
                    aria-label="Docs in this chat"
                    tabIndex={-1}
                    className="mj_HeaderMenu mn_DocsMenu"
                    data-look="new"
                    onKeyDown={(event) => {
                        if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            setOpen(false);
                            opener.current?.focus({ preventScroll: true });
                        } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
                            const items = Array.from(event.currentTarget.querySelectorAll("button"));
                            if (!items.length) return;
                            event.preventDefault();
                            const index = items.indexOf(document.activeElement as HTMLButtonElement);
                            const next =
                                event.key === "Home"
                                    ? 0
                                    : event.key === "End"
                                      ? items.length - 1
                                      : (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
                            items[next]?.focus();
                        }
                    }}
                >
                    <div className="mn_DocsMenu_title" aria-hidden="true">
                        Docs in this chat
                    </div>
                    {docs.source.status === "failed" && (
                        <button type="button" onClick={docs.source.retry}>
                            Couldn’t refresh docs · Retry
                        </button>
                    )}
                    {docs.documents.map((doc) => (
                        <DocRow
                            key={doc.id}
                            doc={doc}
                            agent={docs.agent}
                            menu
                            onOpen={() => {
                                setOpen(false);
                                docs.open(doc.id, opener.current);
                            }}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}

export function DocsCard() {
    const docs = useContext(ChatDocsContext);
    const card = docs?.card;
    return card ? (
        <li className="mn_DocCardRow">
            <DocRow agent={docs.agent} doc={card} card onOpen={(trigger) => docs.open(card.id, trigger)} />
        </li>
    ) : null;
}

export function DocsPhoneSwitch({ docs }: { docs: ChatDocs }) {
    return (
        <div className="mn_DocsPhoneSwitch" role="group" aria-label="Chat or document" data-reading={docs.reading}>
            <button
                type="button"
                aria-pressed={!docs.reading}
                onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    docs.setReading(false);
                }}
            >
                Chat
            </button>
            <button type="button" aria-pressed={docs.reading} onClick={() => docs.setReading(true)}>
                Doc
            </button>
        </div>
    );
}
