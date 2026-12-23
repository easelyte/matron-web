/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "react";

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
}: {
    doc: DocSummary;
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
                    v{doc.currentVersion} · {doc.actor.name}
                    {doc.home.kind === "mission" && ` · Mission: ${doc.home.title}`}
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
    const available = Boolean(docs) && fit?.hidden !== true;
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
                    {docs.documents.map((doc) => (
                        <DocRow
                            key={doc.id}
                            doc={doc}
                            menu
                            onOpen={() => {
                                setOpen(false);
                                docs.open(doc.id, opener.current);
                            }}
                        />
                    ))}
                    {!docs.documents.length && (
                        <span role="presentation" className="mn_DocsMenu_title">
                            No docs yet
                        </span>
                    )}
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
            <DocRow doc={card} card onOpen={(trigger) => docs.open(card.id, trigger)} />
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
