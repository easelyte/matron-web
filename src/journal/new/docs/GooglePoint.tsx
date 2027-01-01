/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/
import { useState, type ReactNode } from "react";
import { formatClockTime } from "../../date-format";
import { CheckIcon, FileIcon } from "../../icons";
import { dayName, oneLine, type GooglePoint } from "./google-api";
import { Answer, Name, OutLink } from "./google-ui";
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

const choices: Record<string, string> = { use: "Use it", leave: "Leave it" };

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
    fixed,
    busy,
    refused,
    lost,
    use,
    leave,
    reply,
    children,
}: {
    point: GooglePoint;
    /** What became of it in a prepared draft. */
    outcome?: string;
    /** Nothing can be decided any more. */
    fixed?: boolean;
    busy: boolean;
    refused?: string;
    /** The choice that got no answer, "use" or "leave". Only that one can go out again. */
    lost?: string;
    use: () => void;
    leave: () => void;
    /** Shown after a tap on Reply; undefined when the thread can't take one. */
    reply?: (close: () => void) => ReactNode;
    children?: ReactNode;
}) {
    const [replying, setReplying] = useState(false);
    const { kind, author_label: author, state, occurred_at, text } = point;
    const change = kind !== "comment";
    // The journal couldn't tell what changed: its sentence, and the document to look at.
    const vague = change && !point.old_text && !point.new_text;
    const open = state === "new" || state === "seen";
    const day = dayName(occurred_at);
    const done =
        outcome ??
        (state === "used"
            ? "In your text"
            : state === "left"
              ? "Left out"
              : state === "answered"
                ? "Answered"
                : undefined);
    const typed = author === nameless;
    const usable = point.can_use && !point.may_include_suggestions && refused !== "needs_agent";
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
                    {vague && point.google_url && <OutLink link={point.google_url}>Open in Google Docs</OutLink>}
                </>
            )}
            {!change && point.hidden_removed && <small>Hidden characters were removed</small>}
            {point.may_include_suggestions && <small>May include suggested text</small>}
            {done && (
                <small className="mn_Google_inVersion">
                    {done.startsWith("In ") && <CheckIcon aria-hidden />} {done}
                </small>
            )}
            {children}
            {!fixed && outcome === undefined && open && change && (
                <>
                    {lost && <small>{`No answer yet to “${choices[lost]}”.`}</small>}
                    {!vague && !usable && <small>{whyNot(point)}</small>}
                    <div className="mn_DocShare_actions mn_Google_actions">
                        {usable && lost !== "leave" && (
                            <Answer disabled={busy} onClick={use}>
                                {lost ? "Retry" : choices.use}
                            </Answer>
                        )}
                        {lost !== "use" && (
                            <Answer disabled={busy} onClick={leave}>
                                {lost ? "Retry" : choices.leave}
                            </Answer>
                        )}
                    </div>
                </>
            )}
            {!fixed && outcome === undefined && !children && !change && reply && state !== "answered" && (
                <>
                    {replying ? (
                        reply(() => setReplying(false))
                    ) : (
                        <div className="mn_DocShare_actions mn_Google_actions">
                            <Answer onClick={() => setReplying(true)}>Reply</Answer>
                        </div>
                    )}
                </>
            )}
        </article>
    );
}
