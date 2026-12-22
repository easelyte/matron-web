/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { CloseIcon, FileIcon } from "../../icons";
import { MarkdownBody } from "../../markdown";
import type { TrackerLinkHandler } from "../../types";
import { placePreview, previewRoom, type PreviewPlacement } from "../file-preview/place";
import { SPLIT_DETAIL_MIN } from "../shell/split";
import { SIDE_PANEL_MAX, SIDE_PANEL_MIN } from "../side-panel/side-panel";
import { useSidePanelEscape, useSidePanelWidth } from "../side-panel/use-side-panel";
import type { ChatDocs } from "./context";
import type { DocsSource, DocVersion } from "./source";
import "./docs-panel.pcss";

const timeOf = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export default function DocsPanel({
    docs,
    narrow,
    onTrackerLink,
    host,
}: {
    docs: ChatDocs;
    narrow: boolean;
    host?: RefObject<HTMLElement | null>;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const { conversationId, selected, source } = docs;
    const panel = useRef<HTMLElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const [placement, setPlacement] = useState<PreviewPlacement>();
    const sizing = useSidePanelWidth(conversationId, placement?.width);
    useLayoutEffect(() => {
        const chat = host?.current;
        const row = panel.current?.parentElement;
        if (narrow || !chat || !row) return;
        const measure = () => {
            const next = placePreview({
                windowWidth: window.innerWidth,
                room: previewRoom(row, chat, panel.current),
                hostMin: SPLIT_DETAIL_MIN,
                preferred: SIDE_PANEL_MAX,
            });
            setPlacement((current) => (current?.mode === next.mode && current.width === next.width ? current : next));
        };
        measure();
        const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
        observer?.observe(row);
        observer?.observe(chat);
        window.addEventListener("resize", measure);
        return () => {
            observer?.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [host, narrow]);
    useSidePanelEscape(() => docs.close(true), !narrow || docs.reading, panel);
    useLayoutEffect(() => closeButton.current?.focus({ preventScroll: true }), []);
    if (!selected) return null;
    const closeControl = (
        <button
            ref={closeButton}
            type="button"
            className="mj_IconButton mn_DocsPanel_close"
            aria-label="Close document"
            onClick={() => docs.close(true)}
        >
            <CloseIcon aria-hidden />
        </button>
    );
    return (
        <aside
            ref={panel}
            className="mn_DocsPanel"
            data-look="new"
            data-side-panel=""
            data-mode={narrow ? undefined : placement?.mode}
            aria-label="Document"
            hidden={narrow && !docs.reading}
            style={narrow ? undefined : { width: sizing.width }}
        >
            {!narrow && (
                <div
                    className="mn_DocsPanel_grip"
                    role="separator"
                    aria-label="Resize document panel"
                    aria-orientation="vertical"
                    aria-valuemin={SIDE_PANEL_MIN}
                    aria-valuemax={Math.max(SIDE_PANEL_MIN, placement?.width ?? SIDE_PANEL_MAX)}
                    aria-valuenow={sizing.width}
                    tabIndex={0}
                    onKeyDown={sizing.onKeyDown}
                    {...sizing.handle}
                />
            )}
            {!narrow && (
                <header className="mn_DocsPanel_head">
                    <div>
                        <strong>Docs</strong>
                        <small>{docs.documents.length} in this chat</small>
                    </div>
                    {closeControl}
                </header>
            )}
            <div className="mn_DocsPanel_switcher" role="group" aria-label="Switch document">
                {docs.documents.map((doc) => (
                    <button
                        key={doc.id}
                        type="button"
                        aria-pressed={doc.id === selected.id}
                        onClick={() => docs.open(doc.id, null)}
                    >
                        {doc.id === selected.id && <FileIcon aria-hidden />}
                        {doc.title}
                    </button>
                ))}
            </div>
            <div className="mn_DocsPanel_version">
                <span>
                    v{selected.currentVersion} · {selected.actor.name} ·{" "}
                    <time dateTime={new Date(selected.currentVersionAt).toISOString()}>
                        {timeOf.format(selected.currentVersionAt)}
                    </time>
                </span>
                {narrow && closeControl}
            </div>
            <VersionBody
                key={JSON.stringify([conversationId, selected.id, selected.currentVersion])}
                source={source}
                conversationId={conversationId}
                docId={selected.id}
                number={selected.currentVersion}
                onTrackerLink={onTrackerLink}
            />
        </aside>
    );
}

function VersionBody({
    source,
    conversationId,
    docId,
    number,
    onTrackerLink,
}: {
    source: DocsSource;
    conversationId: string;
    docId: string;
    number: number;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const [version, setVersion] = useState<DocVersion | null>();
    useEffect(() => {
        let active = true;
        setVersion(undefined);
        void source.getVersion(conversationId, docId, number).then(
            (value) => {
                if (active) setVersion(value ?? null);
            },
            () => {
                if (active) setVersion(null);
            },
        );
        return () => {
            active = false;
        };
    }, [source, conversationId, docId, number]);
    return (
        <div className="mn_DocsPanel_scroll">
            {version ? (
                <article className="mn_DocsPanel_paper">
                    <h1>{version.title}</h1>
                    <div className="mj_Markdown">
                        <MarkdownBody
                            text={version.body}
                            label={version.docId}
                            variant="document"
                            onTrackerLink={onTrackerLink}
                        />
                    </div>
                </article>
            ) : (
                <p className="mn_DocsLoading" role="status">
                    {version === null ? "Document unavailable" : "Loading document…"}
                </p>
            )}
        </div>
    );
}
