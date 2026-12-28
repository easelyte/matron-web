/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { useEffect, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { useFeedback } from "../../feedback";
import { addQuote } from "../../quote-lists";
import { MAX_QUOTES, quoteDraftKey } from "../../quote-reply";
import { SelectionChip } from "../../SelectionChip";
import type { ChatDocs } from "./context";
import { documentQuote } from "./document";
import type { DocVersion } from "./source";

function composer(host?: RefObject<HTMLElement | null>) {
    return host?.current?.querySelector<HTMLTextAreaElement>("textarea.mj_ComposerInput_input:enabled:not([readonly])");
}

function passageIn(body: HTMLElement | null) {
    const selection = document.getSelection();
    if (!body || !selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    if (!body.contains(range.commonAncestorContainer)) return;
    const text = selection.toString();
    if (!text.trim()) return;
    const headings = body.querySelectorAll("h1,h2,h3,h4,h5,h6");
    const heading = Array.from(headings)
        .reverse()
        .find((node) => range.comparePoint(node, node.childNodes.length) < 0);
    return { text, section: heading?.textContent?.trim() ?? "", rect: range.getBoundingClientRect() };
}

export function Ask({
    docs,
    version,
    body,
    host,
}: {
    docs: ChatDocs;
    version: DocVersion;
    body: RefObject<HTMLDivElement | null>;
    host?: RefObject<HTMLElement | null>;
}) {
    const [position, place] = useState<{ left: number; top: number; below: boolean }>();
    const feedback = useFeedback();

    useEffect(() => {
        const node = body.current;
        if (!node) return;
        let timer: ReturnType<typeof setTimeout>;
        const update = () => {
            const found = passageIn(node);
            if (!found || !composer(host)) return place(undefined);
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
    }, [body, host]);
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
    const action = `Ask ${docs.agent}`;
    function ask() {
        const live = passageIn(body.current);
        const draft = quoteDraftKey(docs.account, docs.conversationId);
        const input = composer(host);
        place(undefined);
        if (!live || !draft || !input) return;
        const quote = documentQuote(version, draft, docs.conversationId, live.section, live.text);
        if (addQuote(quote) === "full") {
            feedback?.({ message: `${MAX_QUOTES} quotes at most. Remove one first.`, failed: true });
            return;
        }
        document.getSelection()?.removeAllRanges();
        // Keep focus within the tap's user activation so iOS can open the keyboard.
        if (docs.narrow) flushSync(() => docs.setReading(false));
        input.focus();
    }
    return <SelectionChip selection={position} newLook action={action} label={action} onClick={ask} />;
}
