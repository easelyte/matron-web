/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { MarkdownBody } from "../../markdown";
import type { TrackerLinkHandler } from "../../types";
import type { ChatDocs } from "./context";
import { Ask } from "./Ask";
import { Drawing } from "./Drawing";
import { downloadDocument } from "./document";
import type { DocSummary, DocsSource, DocVersion } from "./source";

export default function VersionBody({
    ask,
    host,
    onDownload,
    source,
    conversationId,
    summary,
    visible = true,
    onTrackerLink,
}: {
    ask?: ChatDocs;
    host?: RefObject<HTMLElement | null>;
    onDownload: (download?: { summary: DocSummary; save: () => void }) => void;
    source: DocsSource;
    conversationId: string;
    summary: DocSummary;
    visible?: boolean;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const { id: docId, version: number } = summary;
    const [version, setVersion] = useState<DocVersion | null>();
    const body = useRef<HTMLDivElement>(null);
    const [attempt, retry] = useState(0);
    useEffect(() => {
        if (!visible) return;
        setVersion((previous) => (previous?.id === docId && previous.version === number ? previous : undefined));
        const request = new AbortController();
        let loaded = false;
        void source.getVersion(conversationId, docId, number, request.signal).then(
            (value) => {
                if (request.signal.aborted) return;
                loaded = !!value;
                setVersion(value?.id === docId && value.version === number ? value : null);
            },
            () => {
                if (!request.signal.aborted) setVersion(null);
            },
        );
        // Retry an interrupted read when the page returns.
        let interrupted = false;
        const resume = () => {
            if (document.visibilityState === "hidden") interrupted = !loaded;
            if (document.visibilityState === "visible" && interrupted) retry((count) => count + 1);
        };
        document.addEventListener("visibilitychange", resume);
        return () => {
            document.removeEventListener("visibilitychange", resume);
            request.abort();
        };
    }, [source, conversationId, docId, number, attempt, visible]);
    useLayoutEffect(() => {
        if (!version) return;
        onDownload({ summary: version, save: () => downloadDocument(version) });
        return () => onDownload(undefined);
    }, [version, onDownload]);
    return (
        <div className="mn_DocsPanel_scroll" role="region" aria-label="Document content" tabIndex={0}>
            {version?.id === docId && version.version === number ? (
                <article className="mn_DocsPanel_paper">
                    <DocumentPaper version={version} body={body} onTrackerLink={onTrackerLink} />
                    {visible && ask && <Ask docs={ask} version={version} body={body} host={host} />}
                </article>
            ) : (
                <p className="mn_DocsLoading" role="status">
                    {version === null ? (
                        <>
                            Document unavailable{" "}
                            <button
                                type="button"
                                className="mn_DocsAction mj_RetryButton"
                                onClick={() => retry(attempt + 1)}
                            >
                                Retry
                            </button>
                        </>
                    ) : (
                        "Loading document…"
                    )}
                </p>
            )}
        </div>
    );
}

const plain = (text: string): string =>
    text
        .replace(/[*_`\s]+/g, " ")
        .trim()
        .toLowerCase();

/** The text without a first heading that only repeats the title, which is drawn above it. */
function belowTitle({ title, markdown }: Pick<DocVersion, "title" | "markdown">): string {
    const heading = /^\s*#{1,2}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(markdown);
    return heading && plain(heading[1]) === plain(title) ? markdown.slice(heading[0].length) : markdown;
}

export function DocumentPaper({
    version,
    body,
    onTrackerLink,
}: {
    version: Pick<DocVersion, "title" | "markdown">;
    body: RefObject<HTMLDivElement | null>;
    onTrackerLink?: TrackerLinkHandler;
}) {
    return (
        <>
            <h1>{version.title}</h1>
            <div ref={body} className="mj_Markdown">
                <MarkdownBody
                    text={belowTitle(version)}
                    label="document"
                    variant="document"
                    drawing={Drawing}
                    skipHtml={false}
                    onTrackerLink={onTrackerLink}
                />
            </div>
        </>
    );
}
