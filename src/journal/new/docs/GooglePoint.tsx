/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState, type ReactNode } from "react";
import { formatClockTime } from "../../date-format";
import { CheckIcon, FileIcon } from "../../icons";
import { PillButton } from "../primitives/primitives";
import { dayName, googleLink, oneLine, type GooglePoint } from "./google-api";
import { Name } from "./google-ui";
import { nameless } from "./GoogleSend";

/** Struck out and marked, in its sentence where the journal sent one. */
function Edit({ quote, old_text: old, new_text: now }: Pick<GooglePoint, "quote" | "old_text" | "new_text">) {
    const parts = quote && old ? quote.split(old) : [];
    const spaces = !`${old ?? ""}${now ?? ""}`.trim();
    const change = (
        <>
            {old && <del>{old}</del>}
            {old && now && " "}
            {now && <ins>{now}</ins>}
        </>
    );
    if (parts.length === 2)
        return (
            <p>
                {parts[0]}
                {change}
                {parts[1]}
            </p>
        );
    return (
        <>
            {quote && <blockquote>{quote}</blockquote>}
            <p>{change}</p>
            {spaces && <small>Only spaces changed</small>}
        </>
    );
}

/** Why an edit can't go straight into the draft: one short line in place of "Use it". */
const whyNot = ({ hidden_removed: hidden }: GooglePoint) =>
    hidden ? "Hidden characters were removed. Ask the agent to work this in." : "Ask the agent to work this in";

/**
 * One thing the client said. Their words, name and passage are outside text: plain strings, never
 * Markdown, links or HTML.
 */
export function PointCard({
    point,
    outcome,
    busy,
    refused,
    use,
    leave,
    reply,
    children,
}: {
    point: GooglePoint;
    /** What became of it in a prepared draft. */
    outcome?: string;
    busy: boolean;
    refused?: string;
    use: () => void;
    leave: () => void;
    /** Shown after a tap on Reply; undefined when the thread can't take one. */
    reply?: (close: () => void) => ReactNode;
    children?: ReactNode;
}) {
    const [replying, setReplying] = useState(false);
    const { kind, author_label: author, state, used_version, occurred_at, text } = point;
    const change = kind !== "comment";
    // The journal couldn't tell what changed: its sentence, and the document to look at.
    const vague = change && !point.old_text && !point.new_text;
    const link = vague && point.google_url && googleLink(point.google_url);
    const open = state === "new" || state === "seen";
    const day = dayName(occurred_at);
    const done =
        outcome ??
        (state === "used"
            ? `In v${used_version}`
            : state === "left"
              ? "Left out"
              : state === "answered"
                ? "Answered"
                : undefined);
    const typed = author === nameless;
    return (
        <article
            className="mn_DocShare_comment mn_Google_point"
            data-seen={`${point.source_revision}:${point.id}`}
            aria-label={typed ? author : `${oneLine(author)}, ${change ? "edit" : "comment"}`}
        >
            <header className="mn_Google_byline">
                <span className="mn_ShareAvatar" aria-hidden>
                    {typed ? <FileIcon /> : Array.from(author.trim())[0]?.toLocaleUpperCase()}
                </span>
                <div>
                    <strong>
                        <Name>{author}</Name>
                    </strong>
                    <small>
                        {day !== "Today" && `${day}, `}
                        {formatClockTime(occurred_at)}
                        {!typed && " · in Google Docs"}
                    </small>
                </div>
            </header>
            {change && !vague ? (
                <Edit {...point} />
            ) : (
                <>
                    {point.quote && <blockquote>{point.quote}</blockquote>}
                    <p>{text}</p>
                    {link && (
                        <a className="mn_DocsRoute" href={link} target="_blank" rel="noopener noreferrer">
                            Open in Google Docs
                        </a>
                    )}
                </>
            )}
            {!change && point.hidden_removed && <small>Hidden characters were removed</small>}
            {done && (
                <small className="mn_Google_inVersion">
                    {done.startsWith("In v") && <CheckIcon aria-hidden />} {done}
                </small>
            )}
            {children}
            {outcome === undefined && open && change && (
                <>
                    {!vague && (!point.can_use || refused === "needs_agent") && <small>{whyNot(point)}</small>}
                    <div className="mn_DocShare_actions mn_Google_actions">
                        {point.can_use && refused !== "needs_agent" && (
                            <PillButton
                                variant="outline"
                                className="mn_PillButton_answer"
                                disabled={busy}
                                onClick={use}
                            >
                                Use it
                            </PillButton>
                        )}
                        <PillButton variant="outline" className="mn_PillButton_answer" disabled={busy} onClick={leave}>
                            Leave it
                        </PillButton>
                    </div>
                </>
            )}
            {outcome === undefined && !children && !change && reply && state !== "answered" && (
                <>
                    {replying ? (
                        reply(() => setReplying(false))
                    ) : (
                        <div className="mn_DocShare_actions mn_Google_actions">
                            <PillButton
                                variant="outline"
                                className="mn_PillButton_answer"
                                onClick={() => setReplying(true)}
                            >
                                Reply
                            </PillButton>
                        </div>
                    )}
                </>
            )}
        </article>
    );
}
