/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState } from "react";

import { MarkdownBody } from "../../markdown";
import type { TrackerLinkHandler } from "../../types";
import type { DocsSource, DocVersion } from "./source";

export default function VersionBody({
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
        const request = new AbortController();
        void (async () => source.getVersion(conversationId, docId, number, request.signal))().then(
            (value) => {
                if (request.signal.aborted) return;
                setVersion(
                    value?.docId === docId && value.number === number && value.format === "markdown-v1" ? value : null,
                );
            },
            () => {
                if (!request.signal.aborted) setVersion(null);
            },
        );
        return () => request.abort();
    }, [source, conversationId, docId, number]);
    return (
        <div className="mn_DocsPanel_scroll" role="region" aria-label="Document content" tabIndex={0}>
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
