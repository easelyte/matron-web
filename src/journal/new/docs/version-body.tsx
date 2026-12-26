/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState } from "react";

import { MarkdownBody } from "../../markdown";
import type { TrackerLinkHandler } from "../../types";
import type { DocSummary, DocsSource, DocVersion } from "./source";

export default function VersionBody({
    source,
    conversationId,
    summary,
    visible = true,
    onTrackerLink,
}: {
    source: DocsSource;
    conversationId: string;
    summary: DocSummary;
    visible?: boolean;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const { id: docId, version: number } = summary;
    const [version, setVersion] = useState<DocVersion | null>();
    const [attempt, retry] = useState(0);
    useEffect(() => {
        if (!visible) return;
        setVersion((previous) => (previous?.version === number ? previous : undefined));
        const request = new AbortController();
        void source.getVersion(conversationId, docId, number, request.signal).then(
            (value) => {
                if (request.signal.aborted) return;
                setVersion(value?.id === docId && value.version === number ? value : null);
            },
            () => {
                if (!request.signal.aborted) setVersion(null);
            },
        );
        return () => request.abort();
    }, [source, conversationId, docId, number, attempt, summary, visible]);
    return (
        <div className="mn_DocsPanel_scroll" role="region" aria-label="Document content" tabIndex={0}>
            {version && version.version === number ? (
                <article className="mn_DocsPanel_paper">
                    <h1>{version.title}</h1>
                    <div className="mj_Markdown">
                        <MarkdownBody
                            text={version.markdown}
                            label="document"
                            variant="document"
                            onTrackerLink={onTrackerLink}
                        />
                    </div>
                </article>
            ) : (
                <p className="mn_DocsLoading" role="status">
                    {version === null ? (
                        <>
                            Document unavailable{" "}
                            <button type="button" onClick={() => retry(attempt + 1)}>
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
