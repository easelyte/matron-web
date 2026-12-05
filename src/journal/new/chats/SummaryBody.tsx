/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";

interface SummaryBlock {
    bullet: boolean;
    text: string;
}

/** Keep the digest's paragraph boundaries. The bridge uses bullet glyphs, but
 * generated summaries can also contain Markdown bullets. Unmarked continuation
 * lines belong to the current block until a blank line or a new bullet. */
export function summaryBlocks(source: string): SummaryBlock[] {
    const blocks: SummaryBlock[] = [];
    let current: SummaryBlock | undefined;
    for (const raw of source.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) {
            current = undefined;
            continue;
        }
        const marker = /^(?:•\s*|[-*+]\s+)/.exec(line);
        if (marker || !current) {
            current = { bullet: !!marker, text: line.slice(marker?.[0].length ?? 0) };
            blocks.push(current);
        } else {
            current.text += ` ${line}`;
        }
    }
    return blocks.filter((block) => block.text.trim());
}

/** Expanded digest: the header is the only disclosure. The existing bounded
 * scroll region keeps long summaries from taking over the conversation. */
export function SummaryBody({ blocks }: { blocks: SummaryBlock[] }): React.ReactElement {
    const content: React.ReactNode[] = [];
    for (let i = 0; i < blocks.length;) {
        const block = blocks[i];
        if (!block.bullet) {
            content.push(<p key={i}>{block.text}</p>);
            i++;
            continue;
        }
        let end = i + 1;
        while (blocks[end]?.bullet) end++;
        // A lone bullet introducing prose reads as a paragraph, not a list.
        if (end === i + 1 && blocks[end] && !blocks[end].bullet) {
            content.push(<p key={i}>{block.text}</p>);
        } else {
            content.push(
                <ul key={i} className="mj_PinnedSummary_list">
                    {blocks.slice(i, end).map((item, index) => (
                        <li key={index} className="mj_PinnedSummary_item">
                            {item.text}
                        </li>
                    ))}
                </ul>,
            );
        }
        i = end;
    }
    return <div className="mn_PinnedSummary_content">{content}</div>;
}
