/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React, { useEffect, useState } from "react";

import { JournalApiError } from "./api";
import { useLook } from "./look";
import { MarkdownBody } from "./markdown";
import {
    handoverPhase,
    handoverOutcomeText,
    handoverCountsText,
    keepLevelText,
    HANDOVER_REPLY_HINT,
    type HandoverPhase,
    type HandoverDetails,
    type PeopleCard,
} from "./people-card";
import { asString, type Grant, type GrantAnswer } from "./types";

export function formatSize(bytes: number | null): string {
    if (bytes === null) return "";
    if (bytes < 1000) return `${bytes} B`;
    // Roll over once the KB figure rounds to 1000, so 999,600 reads "1.0 MB", not "1000 KB".
    if (Math.round(bytes / 1000) < 1000) return `${Math.round(bytes / 1000)} KB`;
    return `${(bytes / (1000 * 1000)).toFixed(1)} MB`;
}

type AnswerState =
    { kind: "idle" } | { kind: "sending"; decision: GrantAnswer["decision"] } | { kind: "failed"; message: string };

/**
 * A hand-over's own part of the card: the brief, what will cross, the files (ticked boxes on the
 * owner's side, all ticked to start) and the answer buttons, or how it was answered.
 */
export function HandoverSection({
    card,
    details,
    loadGrant,
    answerGrant,
    onPhase,
}: {
    card: PeopleCard;
    details: HandoverDetails;
    loadGrant?: (grantId: string) => Promise<Grant>;
    answerGrant?: (grantId: string, answer: GrantAnswer) => Promise<Grant>;
    onPhase?: (phase: HandoverPhase) => void;
}): React.ReactElement {
    const out = card.direction === "out";
    const { grantId } = details;
    // The new Chats look puts the filled answer first, as the design does (in the DOM, so the
    // keyboard meets it first too).
    const approveFirst = useLook("chats") === "new";
    // Until the journal says otherwise the card is open; a card with nothing to read it from stays so.
    const [phase, setPhase] = useState<HandoverPhase | null>(() => (grantId && loadGrant ? null : "open"));
    useEffect(() => {
        if (phase) onPhase?.(phase);
    }, [phase, onPhase]);
    const [answer, setAnswer] = useState<AnswerState>({ kind: "idle" });
    const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
    // The owner's say on what they keep: the asking agent's choice to start, theirs to change.
    const [keepContributing, setKeepContributing] = useState(() => details.keepLevel === "contribute");
    // A newer payload for the same card starts the switch again from what it asks.
    useEffect(() => {
        setKeepContributing(details.keepLevel === "contribute");
    }, [details.keepLevel]);

    // The card may have been answered on another device, or on the mirror item: ask the journal.
    useEffect(() => {
        if (!grantId || !loadGrant) return;
        let live = true;
        loadGrant(grantId).then(
            (grant) => {
                if (live) setPhase(handoverPhase(grant));
            },
            (error: unknown) => {
                // A grant the journal no longer shows is over; an unreachable journal leaves the
                // buttons up, and the answer itself says if the card was already answered.
                if (live) setPhase(error instanceof JournalApiError && error.status === 404 ? "ended" : "open");
            },
        );
        return () => {
            live = false;
        };
        // loadGrant is a fresh closure each render; the lookup depends only on the grant.
    }, [grantId]);

    const toggle = (mediaId: string): void => {
        setExcluded((previous) => {
            const next = new Set(previous);
            if (next.has(mediaId)) next.delete(mediaId);
            else next.add(mediaId);
            return next;
        });
    };

    const send = async (decision: GrantAnswer["decision"]): Promise<void> => {
        if (!answerGrant || !grantId || answer.kind === "sending") return;
        setAnswer({ kind: "sending", decision });
        const body: GrantAnswer =
            decision === "approve" && out
                ? {
                      decision,
                      exclude_media: details.attachments
                          .filter((file) => excluded.has(file.mediaId))
                          .map((file) => file.mediaId),
                      keep_level: keepContributing ? "contribute" : "read",
                  }
                : { decision };
        try {
            const grant = await answerGrant(grantId, body);
            setPhase(handoverPhase(grant));
            setAnswer({ kind: "idle" });
        } catch (error) {
            if (error instanceof JournalApiError && (error.status === 409 || error.status === 404)) {
                const blockedBy = asString(error.body?.blocked_by);
                setAnswer({
                    kind: "failed",
                    message:
                        error.status === 404
                            ? "This hand-over is no longer open."
                            : blockedBy === "expired"
                              ? "This hand-over expired."
                              : blockedBy && blockedBy !== "pending"
                                ? `It can no longer be handed over (${blockedBy.replace(/_/g, " ")}).`
                                : "Already answered.",
                });
                if (error.status === 404) {
                    setPhase("ended");
                } else if (loadGrant) {
                    // Answered elsewhere: no buttons until the journal says where it stands, so
                    // nothing can post a second answer meanwhile. Only a 404 ends the card; an
                    // unreachable journal leaves it open, as on mount.
                    setPhase(null);
                    loadGrant(grantId).then(
                        (grant) => setPhase(handoverPhase(grant)),
                        (reloadError: unknown) =>
                            setPhase(
                                reloadError instanceof JournalApiError && reloadError.status === 404 ? "ended" : "open",
                            ),
                    );
                } else {
                    setPhase("ended");
                }
            } else {
                setAnswer({ kind: "failed", message: "Not sent — check the connection and try again." });
            }
        }
    };

    const outcome = phase ? handoverOutcomeText(phase, card.direction, card.person) : null;
    const answerable = !!answerGrant && !!grantId && phase !== null && phase === "open";
    const sending = answer.kind === "sending";
    const listFiles = out && details.attachments.length > 0;
    const approveLabel = out ? "Approve" : "Accept";
    const approve = (
        <button
            type="button"
            className="mj_PromptOption_affirmative"
            disabled={sending}
            onClick={() => void send("approve")}
        >
            {approveLabel}
        </button>
    );

    return (
        <>
            {details.brief ? (
                <div className="mj_HandoverBrief">
                    <span className="mj_SpawnDetail_label">Brief</span>
                    <div className="mj_HandoverBrief_body">
                        <MarkdownBody text={details.brief} label={`handover-${grantId}`} />
                    </div>
                </div>
            ) : null}
            <div className="mj_SpawnDetails">
                <div className="mj_SpawnDetail mj_HandoverCounts">
                    <span className="mj_SpawnDetail_label">{out ? "Copies" : "Arrives"}</span>
                    <span className="mj_SpawnDetail_value">{handoverCountsText(details)}</span>
                </div>
            </div>
            {listFiles ? (
                <fieldset className="mj_HandoverFiles" disabled={!answerable || sending}>
                    <legend className="mj_SpawnDetail_label">Files to send</legend>
                    {details.attachments.map((file) => (
                        <label key={file.mediaId} className="mj_HandoverFile">
                            <input
                                type="checkbox"
                                checked={!excluded.has(file.mediaId)}
                                onChange={() => toggle(file.mediaId)}
                            />
                            <span className="mj_HandoverFile_name">{file.name}</span>
                            <span className="mj_HandoverFile_meta">
                                {[file.itemNum !== null ? `#${file.itemNum}` : "", formatSize(file.size)]
                                    .filter(Boolean)
                                    .join(" · ")}
                            </span>
                        </label>
                    ))}
                </fieldset>
            ) : null}
            {out ? (
                <div className="mj_HandoverKeep">
                    <label className="mj_HandoverKeep_toggle">
                        <input
                            type="checkbox"
                            role="switch"
                            checked={keepContributing}
                            disabled={!answerable || sending}
                            onChange={() => setKeepContributing((on) => !on)}
                        />
                        <span>Keep contributing after the hand-over</span>
                    </label>
                    <p className="mj_HandoverKeep_hint">
                        {keepLevelText(keepContributing ? "contribute" : "read", "out", card.person)}
                    </p>
                </div>
            ) : (
                <p className="mj_HandoverKeep_hint">{keepLevelText(details.keepLevel, "in", card.person)}</p>
            )}
            {answerable ? (
                <div className="mj_PromptOptions mj_HandoverOptions">
                    {approveFirst && approve}
                    <button type="button" disabled={sending} onClick={() => void send("decline")}>
                        Decline
                    </button>
                    {!approveFirst && approve}
                </div>
            ) : null}
            {sending ? (
                <div className="mj_PromptResolved mj_PromptResolved_pending">
                    <span className="mj_PromptGlyph" aria-hidden="true" />
                    <span className="mj_Muted">Sending…</span>
                </div>
            ) : null}
            {answer.kind === "failed" ? (
                <div className="mj_PromptResolved mj_PromptResolved_expired" role="status">
                    <span className="mj_PromptGlyph" aria-hidden="true" />
                    <span className="mj_Answered">{answer.message}</span>
                </div>
            ) : null}
            {outcome ? (
                <div
                    className={`mj_PromptResolved mj_HandoverOutcome ${
                        phase === "sent" || phase === "handed"
                            ? "mj_PromptResolved_approved"
                            : "mj_PromptResolved_declined"
                    }`}
                >
                    <span className="mj_PromptGlyph" aria-hidden="true" />
                    <span className="mj_Answered">{outcome}</span>
                </div>
            ) : null}
            {out && (answerable || phase === "sent") ? <p className="mj_HandoverHint">{HANDOVER_REPLY_HINT}</p> : null}
        </>
    );
}
