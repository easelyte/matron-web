/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { Icon } from "../../icons";
import { useFeedback } from "../../feedback";
import { addQuote } from "../../quote-lists";
import { MAX_QUOTES, quoteDraftKey } from "../../quote-reply";
import { SelectionChip } from "../../SelectionChip";
import { ChatBubbleIcon } from "../shell/rail-icons";
import { composer } from "./composer";
import type { ChatDocs } from "./context";
import { documentQuote } from "./document";
import type { DocVersion } from "./source";
import { midSentence, YOUR_AGENT } from "../../agent-name";

export function AskSparkle() {
    return (
        <Icon>
            <path d="M12 3a9 9 0 0 0 9 9 9 9 0 0 0-9 9 9 9 0 0 0-9-9 9 9 0 0 0 9-9Z" />
        </Icon>
    );
}

/** The words chosen in the page, and the heading they stand under. */
export function passageIn(body: HTMLElement | null) {
    const selection = document.getSelection();
    if (!body || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!body.contains(range.commonAncestorContainer)) return;
    const text = selection.toString();
    if (!text.trim()) return;
    const headings = body.querySelectorAll(":is(h1,h2,h3,h4,h5,h6):not([data-unquoted])");
    const heading = Array.from(headings)
        .reverse()
        .find((node) => range.comparePoint(node, node.childNodes.length) < 0);
    return { text, section: heading?.textContent?.trim() ?? "", rect: range.getBoundingClientRect(), range };
}

export const canAskChat = (docs?: ChatDocs, host?: RefObject<HTMLElement | null>) => !!docs && !!composer(host);

/** Puts words of a document into the chat's message box as a quote. */
export function askChat({
    docs,
    host,
    version,
    text,
    section,
    feedback,
}: {
    docs: ChatDocs;
    host?: RefObject<HTMLElement | null>;
    version: Pick<DocVersion, "title" | "id" | "version">;
    text: string;
    section: string;
    feedback: ReturnType<typeof useFeedback>;
}) {
    const draft = quoteDraftKey(docs.account, docs.conversationId);
    const input = composer(host);
    if (!draft || !input) return;
    const quote = documentQuote(version, draft, docs.conversationId, section, text);
    if (addQuote(quote) === "full") {
        feedback?.({ message: `${MAX_QUOTES} quotes at most. Remove one first.`, failed: true });
        return;
    }
    document.getSelection()?.removeAllRanges();
    // Keep focus within the tap's user activation so iOS can open the keyboard.
    if (docs.narrow) flushSync(() => docs.setReading(false));
    input.focus();
}

export function Ask({
    docs,
    version,
    body,
    host,
    onComment,
    onAsk,
    agent,
}: {
    docs?: ChatDocs;
    /** Who is asked, where that isn't the chat's own agent. */
    agent?: string;
    onComment?: (range: Range) => void;
    onAsk?: (text: string, section: string) => void;
    version: Pick<DocVersion, "title" | "id" | "version">;
    body: RefObject<HTMLDivElement | null>;
    host?: RefObject<HTMLElement | null>;
}) {
    const [position, place] = useState<{ left: number; top: number; below: boolean }>();
    const feedback = useFeedback();
    const canAsk = !!docs || !!onAsk;
    const canComment = !!onComment;
    const pickChat = !!onAsk;

    useEffect(() => {
        const node = body.current;
        if (!node) return;
        let timer: ReturnType<typeof setTimeout>;
        const update = () => {
            const found = passageIn(node);
            if (!found || (!canComment && !pickChat && !(canAsk && composer(host)))) return place(undefined);
            const { rect } = found;
            const below = window.matchMedia?.("(pointer: coarse)").matches ?? false;
            place({ left: rect.left + rect.width / 2, top: below ? rect.bottom : rect.top, below });
        };
        const change = () => {
            clearTimeout(timer);
            place(undefined);
            const selection = document.getSelection();
            if (
                selection &&
                !selection.isCollapsed &&
                node.contains(selection.anchorNode) &&
                node.contains(selection.focusNode)
            )
                timer = setTimeout(update, 120);
        };
        document.addEventListener("selectionchange", change);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("selectionchange", change);
        };
    }, [body, host, canAsk, canComment, pickChat]);
    useEffect(() => {
        if (!position) return;
        const dismiss = () => place(undefined);
        const key = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !event.isComposing) {
                event.preventDefault();
                dismiss();
                document.getSelection()?.removeAllRanges();
                body.current?.closest<HTMLElement>('[role="region"]')?.focus({ preventScroll: true });
            } else if (
                event.key === "Tab" &&
                !event.shiftKey &&
                !document.activeElement?.closest(".mj_QuoteReplySelection")
            ) {
                event.preventDefault();
                body.current?.parentElement
                    ?.querySelector<HTMLButtonElement>(".mj_QuoteReplySelection button")
                    ?.focus({ preventScroll: true });
            }
        };
        document.addEventListener("keydown", key, true);
        window.addEventListener("resize", dismiss);
        const scroll = body.current?.closest(".mn_DocsPanel_scroll");
        scroll?.addEventListener("scroll", dismiss);
        return () => {
            document.removeEventListener("keydown", key, true);
            window.removeEventListener("resize", dismiss);
            scroll?.removeEventListener("scroll", dismiss);
        };
    }, [position, body]);
    if (!position) return null;
    const action = `Ask ${midSentence(agent ?? docs?.agent ?? YOUR_AGENT)}`;
    function ask() {
        const live = passageIn(body.current);
        if (!live) return;
        if (onAsk) {
            onAsk(live.text, live.section);
            document.getSelection()?.removeAllRanges();
            place(undefined);
            return;
        }
        if (!docs) return;
        place(undefined);
        askChat({ docs, host, version, text: live.text, section: live.section, feedback });
    }
    return (
        <SelectionChip
            selection={position}
            newLook
            action={action}
            label={action}
            icon={onComment && <AskSparkle />}
            onClick={pickChat || (canAsk && composer(host)) ? ask : undefined}
            extra={
                onComment && {
                    label: "Comment",
                    icon: <ChatBubbleIcon aria-hidden />,
                    onClick: () => {
                        const selection = document.getSelection();
                        if (selection?.rangeCount !== 1) return;
                        onComment(selection.getRangeAt(0));
                        selection.removeAllRanges();
                        place(undefined);
                    },
                }
            }
        />
    );
}
