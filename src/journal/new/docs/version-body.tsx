/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";

import { useFeedback } from "../../feedback";
import { MarkdownBody, RichTextContext } from "../../markdown";
import type { TrackerLinkHandler } from "../../types";
import type { ChatDocs } from "./context";
import { deferred } from "../../lazy";
import { Ask, askChat, canAskChat } from "./Ask";
import { Drawing } from "./Drawing";
import { downloadDocument } from "./document";
import type { PageEdit } from "./editor/EditorPage";
import { SaveError } from "./editor/SaveLine";
import type { DocSummary, DocsSource, DocVersion } from "./source";
import "./doc-page.pcss";

export default function VersionBody({
    ask,
    host,
    onDownload,
    source,
    conversationId,
    summary,
    visible = true,
    onTrackerLink,
    editing = false,
    edit,
}: {
    ask?: ChatDocs;
    host?: RefObject<HTMLElement | null>;
    onDownload: (download?: { summary: DocSummary; save: () => void }) => void;
    source: DocsSource;
    conversationId: string;
    summary: DocSummary;
    visible?: boolean;
    onTrackerLink?: TrackerLinkHandler;
    /** Documents can be edited here; `edit` once this one can. */
    editing?: boolean;
    edit?: PageEdit;
}) {
    const { id: docId, version: number } = summary;
    const feedback = useFeedback();
    const [version, setVersion] = useState<DocVersion | null>();
    const body = useRef<HTMLDivElement>(null);
    const [attempt, retry] = useState(0);
    useEffect(() => {
        if (!visible) return;
        // A page one types in stays while its next version is on the way.
        setVersion((previous) =>
            previous?.id === docId && (editing || previous.version === number) ? previous : undefined,
        );
        const request = new AbortController();
        let loaded = false;
        const settle = (value: DocVersion | null) =>
            setVersion((previous) => (!value && editing && previous?.id === docId ? previous : value));
        void source.getVersion(conversationId, docId, number, request.signal).then(
            (value) => {
                if (request.signal.aborted) return;
                loaded = !!value;
                settle(value?.id === docId && value.version === number ? value : null);
            },
            () => {
                if (!request.signal.aborted) settle(null);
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
    }, [source, conversationId, docId, number, attempt, visible, editing]);
    useLayoutEffect(() => {
        if (!version) return;
        onDownload({ summary: version, save: () => downloadDocument(version) });
        return () => onDownload(undefined);
    }, [version, onDownload]);
    const reader = (
        <div className="mn_DocsPanel_scroll" role="region" aria-label="Document content" tabIndex={0}>
            {version?.id === docId && (editing || version.version === number) ? (
                <article className="mn_DocsPanel_paper">
                    {editing ? (
                        <DocPage
                            version={version}
                            body={body}
                            edit={edit}
                            agent={ask?.agent ?? "Claude"}
                            askable={() => canAskChat(ask, host)}
                            onAsk={
                                ask &&
                                ((text, section) => askChat({ docs: ask, host, version, text, section, feedback }))
                            }
                            onTrackerLink={onTrackerLink}
                        />
                    ) : (
                        <>
                            <DocumentPaper version={version} body={body} onTrackerLink={onTrackerLink} />
                            {visible && ask && <Ask docs={ask} version={version} body={body} host={host} />}
                        </>
                    )}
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
    return (
        <>
            {reader}
            {edit && <SaveError path={edit.path} />}
        </>
    );
}

const EditorPage = deferred<ComponentProps<typeof import("./editor/EditorPage").default>>(
    () => import(/* webpackChunkName: "docs-page" */ "./editor/EditorPage").then((ui) => ui.default),
    ({ version, onTrackerLink }) => <DocumentPaper version={version} titled={false} onTrackerLink={onTrackerLink} />,
    false,
);

/** A document's page where it can be edited: read, chosen from and typed in at one place. */
export function DocPage(props: ComponentProps<typeof import("./editor/EditorPage").default>) {
    return (
        <RichTextContext.Provider value>
            <div ref={props.body} className="mn_DocPage">
                <EditorPage {...props} />
            </div>
        </RichTextContext.Provider>
    );
}

const plain = (text: string): string =>
    text
        .replace(/[*_`\s]+/g, " ")
        .trim()
        .toLowerCase();

export const isTitle = (text: string, title: string) => plain(text) === plain(title);

/** The first heading, where it only repeats the document's title. */
function ownTitle({ title, markdown }: Pick<DocVersion, "title" | "markdown">): string {
    const heading = /^\s*#{1,2}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(markdown);
    return heading && isTitle(heading[1], title) ? heading[0] : "";
}

export function DocumentPaper({
    version,
    body,
    onTrackerLink,
    titled = true,
}: {
    version: Pick<DocVersion, "title" | "markdown">;
    body?: RefObject<HTMLDivElement | null>;
    /** False where a title the text itself doesn't hold is shown around the page. */
    titled?: boolean;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const own = ownTitle(version);
    return (
        <>
            {(titled || own) && <h1 data-unquoted="">{version.title}</h1>}
            <div ref={body} className="mj_Markdown">
                <MarkdownBody
                    text={version.markdown.slice(own.length)}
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
