/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useContext, useId, useLayoutEffect, useRef, useState, type ComponentProps } from "react";

import { ChevronRightIcon, CloseIcon, FileIcon } from "../../icons";
import { deferred } from "../../lazy";
import { useDismissablePopover } from "../../use-dismissable-popover";
import { ChatDocsContext, type ChatDocs } from "./context";
import type { DocSummary } from "./source";

type ReaderProps = ComponentProps<typeof import("./panel").default>;

export const DocsReader =
    process.env.MATRON_DOCS === "1" || process.env.NODE_ENV === "test"
        ? deferred<ReaderProps>(
              () => import(/* webpackChunkName: "docs-reader" */ "./panel").then((module) => module.default),
              ({ docs, narrow }, failed) => (
                  <div className="mn_DocsLoading" data-look="new" hidden={narrow && !docs.reading}>
                      <span role="status">{failed ? "Couldn’t load the document" : "Loading document…"}</span>
                      <button
                          type="button"
                          className="mj_IconButton"
                          aria-label="Close document"
                          onClick={() => docs.close(true)}
                      >
                          <CloseIcon aria-hidden />
                      </button>
                  </div>
              ),
              false,
          )
        : () => null;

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
    useDismissablePopover(open, () => setOpen(false), { openerRef: opener, panelRef: panel });
    useLayoutEffect(() => {
        if (open) (panel.current?.querySelector("button") ?? panel.current)?.focus({ preventScroll: true });
    }, [open]);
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
                aria-expanded={open}
                aria-haspopup="menu"
                aria-controls={open ? id : undefined}
                onClick={() => setOpen(!open)}
            >
                <FileIcon aria-hidden />
                <span className="mn_DocsCount" aria-hidden="true">
                    {docs.documents.length}
                </span>
            </button>
            {open && (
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
            <button type="button" aria-pressed={!docs.reading} onClick={() => docs.setReading(false)}>
                Chat
            </button>
            <button type="button" aria-pressed={docs.reading} onClick={() => docs.setReading(true)}>
                Doc
            </button>
        </div>
    );
}
