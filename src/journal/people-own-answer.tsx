/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type React from "react";
import { useRef, useState } from "react";

import { MessageTime } from "./components";
import { ShieldCheckIcon } from "./icons";
import { MarkdownBody } from "./markdown";
import { PillButton } from "./new/primitives/primitives";
import { cleanPeopleChatText } from "./clean-text";
import { NameLine, Row } from "./people-chat-row";
import type { JournalEvent } from "./types";

/** A button that waits for its own request and says when it failed. */
export function useTap(
    say: (error: unknown) => string,
): [busy: boolean, error: string | undefined, tap: (run: () => Promise<void>) => void] {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const pending = useRef(false);
    const tap = (run: () => Promise<void>): void => {
        if (pending.current) return;
        pending.current = true;
        setBusy(true);
        setError(undefined);
        run()
            .catch((reason: unknown) => setError(say(reason)))
            .finally(() => {
                pending.current = false;
                setBusy(false);
            });
    };
    return [busy, error, tap];
}

const USED: Record<string, string> = {
    memories: "your memories",
    search: "your search",
    chats: "your other chats",
    tracker: "your tasks",
    documents: "your other documents",
    files: "private files",
};

/** What of the reader's own the agent looked at for this answer, in words. */
export function usedWords(used: unknown): string | undefined {
    if (!Array.isArray(used)) return;
    const words = used.flatMap((entry: { kind?: unknown; name?: unknown } | null) => {
        const { kind, name } = entry ?? {};
        const word =
            kind === "connector" && typeof name === "string" ? cleanPeopleChatText(name).trim() : USED[String(kind)];
        return word ? [word] : [];
    });
    return words.length ? `Used: ${[...new Set(words)].join(", ")}` : undefined;
}

/** What is said of a post that is here again because a document of it changed. */
export const DOC_CHANGED = "The document changed. Look at it again.";

/** An answer of the reader's own agent that only they see, until they show it. */
export function OwnAnswer({
    event,
    name,
    text,
    peer,
    used,
    children,
    shown,
    show,
    say,
    again,
    replaced,
}: {
    event: JournalEvent;
    name: string;
    text: string;
    peer: string;
    used?: string;
    children?: React.ReactNode;
    shown: boolean;
    /** Sends it on to the other person. Absent when it can't be. `focus`: the button had it. */
    show?: (focus: boolean) => Promise<unknown>;
    say: (error: unknown) => string;
    /** It is here once more, with the document as it is now. */
    again?: boolean;
    /** A newer one has taken its place: it has no button. */
    replaced?: boolean;
}): React.ReactElement {
    const [busy, error, tap] = useTap(say);
    const [sent, setSent] = useState(false);
    return (
        <Row
            kind="mj_EventTile_lastInSection mj_PeopleMessage"
            seq={event.seq}
            before={
                <NameLine name={name} agent time={<MessageTime seq={event.seq} ts={event.ts} now={event.ts} />}>
                    <span className="mj_SenderName_side mj_PeoplePrivate">
                        <ShieldCheckIcon /> Only you see this
                    </span>
                </NameLine>
            }
            after={
                <div className="mj_PeopleAnswer">
                    {children}
                    {used && <small dir="auto">{used}</small>}
                    {shown || sent ? (
                        <small role="status">Shown to {peer}</small>
                    ) : (
                        show &&
                        !replaced && (
                            <>
                                {again && <small role="status">{DOC_CHANGED}</small>}
                                <PillButton
                                    variant="outline"
                                    className="mj_PeopleShow"
                                    disabled={busy}
                                    onClick={({ currentTarget }) => {
                                        const focus = currentTarget === document.activeElement;
                                        tap(async () => {
                                            await show(focus);
                                            setSent(true);
                                        });
                                    }}
                                >
                                    Show {peer}
                                </PillButton>
                            </>
                        )
                    )}
                    {error && !replaced && <small role="alert">{error}</small>}
                </div>
            }
        >
            <div className="mj_Markdown" dir="auto">
                <MarkdownBody text={text} label={`${event.convo_id}:${event.seq}`} chatMessage />
            </div>
        </Row>
    );
}
