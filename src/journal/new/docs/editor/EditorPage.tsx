/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import {
    memo,
    useCallback,
    useEffect,
    useEffectEvent,
    useLayoutEffect,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { midSentence } from "../../../agent-name";
import { reportChunkError } from "../../../chunk-error";
import type { MatronJournalClient } from "../../../client";
import { useFeedback } from "../../../feedback";
import { LinkIcon } from "../../../icons";
import { parseMatronHref } from "../../../markdown";
import type { Session, TrackerLinkHandler } from "../../../types";
import { ChatBubbleIcon } from "../../shell/rail-icons";
import { passageIn } from "../Ask";
import { dropEditDrafts, unsentDrafts, unsentWords } from "../edit-drafts";
import type { DocVersion } from "../source";
import { UNTITLED } from "../title";
import { DocumentPaper } from "../version-body";
import { BLOCKS, BlockMenu, Control, LinkField, STYLES } from "./controls";
import type { Box, Place } from "./engine";
import { AskIcon, BoldIcon, BulletsIcon, ChecksIcon, ItalicIcon, PlusIcon, StyleIcon, UndoIcon } from "./icons";
import type { Closed, Live } from "./live";
import { rescue } from "./Rescue";
import { SaveLine } from "./SaveLine";
import type { Head } from "./sitting";
import type { Asked } from "./versions";
import { otherVersion } from "./who";
import "./editor.pcss";

/** How the reader may change the page. Without it they read, comment and ask. */
export interface PageEdit {
    client: MatronJournalClient;
    account: Session;
    /** The document's address on the server. */
    path: string;
    /** Set for somebody else's document. */
    received?: { share: string; owner: string; head(value: object): Head | undefined };
    head: Head;
    /** Its server joins one person's saves into one version. */
    joins: boolean;
    /** The reader may change the title too: the document is theirs, and its server takes one. */
    named: boolean;
    /** The Markdown window is open: it has the text now. */
    paused: boolean;
    /** Whether the screen around the page is still there to give out what was not saved of a deleted document. */
    unsent?(): boolean;
    markdown(): void;
    /** `revision` of what is shared, for somebody else's document. */
    saved(revision?: number): void;
    refused(): void;
    /** The editor's code could not be fetched. */
    failed(): void;
}

const Paper = memo(
    DocumentPaper,
    (a, b) =>
        a.version.markdown === b.version.markdown && a.version.title === b.version.title && a.unnamed === b.unnamed,
);
const phoneQuery = "(max-width: 599px)";
const watchPhone = (change: () => void) => {
    const query = window.matchMedia?.(phoneQuery);
    query?.addEventListener("change", change);
    return () => query?.removeEventListener("change", change);
};
const isPhone = () => window.matchMedia?.(phoneQuery).matches ?? false;

/** Whether a box on the screen would hide words of the page. */
function hidesWords(page: HTMLElement, top: number, left: number, width: number, height: number): boolean {
    const walk = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        for (const line of range.getClientRects())
            if (line.right > left && line.left < left + width && line.bottom > top + 1 && line.top < top + height - 1)
                return true;
    }
    return false;
}

/** What a page that is only read has chosen: words, nothing else. */
function chosen(page: HTMLElement | null): Place | undefined {
    const range = page && passageIn(page)?.range;
    if (!range) return;
    const lines = [...range.getClientRects()];
    const around: Box = range.getBoundingClientRect();
    return {
        words: true,
        style: "p",
        bold: false,
        italic: false,
        rect: lines[0] ?? around,
        end: lines.at(-1) ?? around,
    };
}

export default function EditorPage({
    version,
    body,
    edit,
    started,
    agent,
    onComment,
    askable,
    onAsk,
    onTitle,
    onTrackerLink,
}: {
    version: Pick<DocVersion, "title" | "markdown">;
    /** The box around the page, which stays the same when the page is opened for typing. */
    body: RefObject<HTMLDivElement | null>;
    edit?: PageEdit;
    /** The reader just made this document: it opens with the caret in its title. */
    started?: boolean;
    agent: string;
    /** `holds` saves the words where they are typed in, and gives the version that has them. */
    onComment?: (range: Range, holds?: Live["holds"]) => void;
    askable?: () => boolean;
    onAsk?: (text: string, section: string) => void;
    /** Whether the page's own title is on the screen. */
    onTitle?: (shown: boolean) => void;
    onTrackerLink?: TrackerLinkHandler;
}) {
    const phone = useSyncExternalStore(watchPhone, isPhone, isPhone);
    const feedback = useFeedback();
    const [code, setCode] = useState<typeof import("./live")>();
    const host = useRef<HTMLDivElement>(null);
    const bar = useRef<HTMLDivElement>(null);
    const live = useRef<Live | undefined>(undefined);
    const [place, setPlace] = useState<Place>();
    const [menu, setMenu] = useState<"style" | "add">();
    const [noSlash, setNoSlash] = useState(false);
    const [link, setLink] = useState<{ start: string; width?: number }>();
    const linking = useRef(false);
    /** The page's last words, while the Markdown window takes them over. */
    const [handed, setHanded] = useState<string>();
    const [title, setTitle] = useState(version.title);
    const [titling, setTitling] = useState(false);
    /** Somebody else gave it another title meanwhile. */
    const [otherTitle, setOtherTitle] = useState<Asked["title"]>();
    const titleField = useRef<HTMLTextAreaElement>(null);
    const named = !!edit?.named;
    const wasTyping = useRef(false);

    const editable = !!edit;
    const paused = edit?.paused;
    const typable = editable && !!code && !paused && handed === undefined;
    const path = edit?.path;
    const scroller = useCallback(() => body.current?.closest<HTMLElement>(".mn_DocsPanel_scroll") ?? null, [body]);

    const failed = useEffectEvent(() => edit?.failed());
    useEffect(() => {
        if (!editable || code) return;
        let gone = false;
        import("./live").then(
            (module) => {
                if (!gone) setCode(module);
            },
            (error: unknown) => {
                reportChunkError(error);
                if (!gone) failed();
            },
        );
        return () => {
            gone = true;
        };
    }, [editable, code]);
    useEffect(() => {
        if (paused) return () => setHanded(undefined);
    }, [paused]);

    const openLink = useEffectEvent(() => {
        if (!live.current) return;
        live.current.engine.hold(true);
        linking.current = true;
        setMenu(undefined);
        setLink({ start: live.current.engine.place().link ?? "", width: phone ? undefined : bar.current?.offsetWidth });
    });
    const changed = useEffectEvent((next: Place) => {
        if (!linking.current) setPlace(next);
        if (next.slash === undefined) setNoSlash(false);
    });
    const closed = useEffectEvent((how: Closed, text: string, edit: PageEdit) => {
        const name = `“${title.trim() || version.title}”`;
        const copied = (copyOk: boolean) => feedback?.({ copyOk });
        if (how === "lost") return rescue(`${name} isn’t saved, and this device’s storage is full.`, text, copied);
        if (how === "gone" && !edit.unsent?.()) {
            // All that this device has of it, as nothing opens it again.
            const left = unsentDrafts(edit.account, edit.path);
            const why = `${name} was deleted, and your last words in it weren’t saved.`;
            return rescue(why, unsentWords(left) || text, copied, () => {
                void dropEditDrafts(edit.client, edit.account, edit.path, left);
            });
        }
        if (how === "kept")
            feedback?.({
                message: `${name} isn’t saved. Your words wait on this device; open it again to save them.`,
                failed: true,
            });
        if (how === "asked")
            feedback?.({
                message: `${name} was changed by someone else too. Both versions wait on this device; open it again to choose.`,
                failed: true,
            });
    });
    const start = useEffectEvent((node: HTMLElement) => {
        const { client, account, path, received, head } = edit!;
        return code!.openPage(node, {
            client,
            account,
            path,
            head,
            share: received?.share,
            owner: received?.owner,
            received: received?.head,
            joins: () => !!edit?.joins,
            label: version.title,
            named: !!edit!.named,
            renamed: setTitle,
            titles: setOtherTitle,
            above() {
                const field = titleField.current;
                field?.focus();
                field?.setSelectionRange(field.value.length, field.value.length);
                return !!field;
            },
            scroller,
            changed,
            openLink,
            copied: (copyOk) => feedback?.({ copyOk }),
            follow(href) {
                const target = parseMatronHref(href);
                if (target && onTrackerLink) onTrackerLink(target.kind, target.target);
                return !!target && (!!onTrackerLink || target.kind !== "link");
            },
            saved: (revision) => edit?.saved(revision),
            refused: () => edit?.refused(),
        });
    });
    const pageEdit = useEffectEvent(() => edit!);
    const startTitle = useEffectEvent(() => {
        setTitle(edit!.head.title ?? version.title);
        if (started && !title.replace(UNTITLED, "")) titleField.current?.focus();
    });
    useLayoutEffect(() => {
        const node = typable && path ? host.current : null;
        if (!node) return;
        const page = start(node);
        const mine = pageEdit();
        live.current = page;
        startTitle();
        return () => {
            live.current = undefined;
            linking.current = false;
            setPlace(undefined);
            setMenu(undefined);
            setLink(undefined);
            setOtherTitle(undefined);
            page.engine.catchUp();
            const text = page.words();
            void page.close().then((how) => closed(how, text, mine));
        };
    }, [typable, path]);
    const base = edit?.head.base;
    useEffect(() => {
        if (edit) live.current?.head(edit.head);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- a new base is a new text
    }, [base]);

    // Its own title on the screen makes the one around it a repetition.
    const titleShown = useEffectEvent((shown: boolean) => onTitle?.(shown));
    useEffect(() => {
        const line = body.current?.querySelector(".mn_DocTitle");
        if (!line || typeof IntersectionObserver === "undefined") return titleShown(false);
        const observer = new IntersectionObserver(([entry]) => titleShown(entry.isIntersecting), { root: scroller() });
        observer.observe(line);
        return () => observer.disconnect();
    }, [body, typable, named, scroller]);

    // Where the caret or the words are: told by the page while one types, by the selection while one reads.
    const read = useEffectEvent(() => {
        if (linking.current) return;
        if (live.current) setPlace((now) => now && live.current!.engine.place());
        else setPlace(chosen(body.current));
    });
    useEffect(() => {
        const scroll = scroller();
        if (!typable) document.addEventListener("selectionchange", read);
        scroll?.addEventListener("scroll", read);
        window.addEventListener("resize", read);
        return () => {
            document.removeEventListener("selectionchange", read);
            scroll?.removeEventListener("scroll", read);
            window.removeEventListener("resize", read);
        };
    }, [scroller, typable]);
    // The keyboard comes up over the tapped line, and the caret lands a moment after it.
    useEffect(() => {
        const viewport = window.visualViewport;
        if (!typable || !viewport) return;
        let timers: ReturnType<typeof setTimeout>[] = [];
        const reveal = () => {
            if (live.current?.engine.focused()) live.current.engine.reveal();
        };
        const resized = () => {
            timers.forEach(clearTimeout);
            timers = [0, 80, 300].map((wait) => setTimeout(reveal, wait));
        };
        viewport.addEventListener("resize", resized);
        return () => {
            timers.forEach(clearTimeout);
            viewport.removeEventListener("resize", resized);
        };
    }, [typable]);

    const run = (id: string) => live.current?.engine.run(id);
    const slash =
        !phone && !noSlash && !menu && !link && place?.slash !== undefined
            ? BLOCKS.filter(({ label }) => label.toLowerCase().startsWith(place.slash!.toLowerCase()))
            : [];
    const closeMenu = useCallback(() => {
        setMenu(undefined);
        setNoSlash(true);
    }, []);
    const pick = (id: string) => {
        setMenu(undefined);
        const page = live.current;
        if (!page) return;
        if (!menu) page.engine.run("/" + (id === "markdown" ? "" : id));
        else if (id !== "markdown") page.engine.run(id);
        if (id !== "markdown") return;
        setHanded(page.markdown());
        void page.hand().then(() => edit?.markdown());
    };
    const closeLink = (address?: string) => {
        linking.current = false;
        setLink(undefined);
        const engine = live.current?.engine;
        engine?.focus();
        engine?.hold(false);
        if (address) engine?.link(address);
        engine?.reveal();
    };
    const comment = () => {
        const range = passageIn(body.current)?.range;
        if (range) onComment?.(range, live.current && (async (find) => live.current?.holds(find)));
    };
    const ask = () => {
        const passage = passageIn(body.current);
        if (passage) onAsk?.(passage.text, passage.section);
    };

    const words = !!place?.words;
    const style = STYLES.find(({ id }) => id === place?.style) ?? STYLES[0];
    const toggle = (which: typeof menu) => setMenu(menu === which ? undefined : which);
    const bold = <Control label="Bold" icon={BoldIcon} pressed={!!place?.bold} onClick={() => run("bold")} />;
    const linkTool = <Control label="Link" icon={LinkIcon} onClick={openLink} />;
    const commentTool = onComment && (
        <Control label="Comment" text={typable ? undefined : "Comment"} icon={ChatBubbleIcon} onClick={comment} />
    );
    const askTool = onAsk && (askable?.() ?? true) && (
        <Control label={`Ask ${midSentence(agent)}`} text={`Ask ${midSentence(agent)}`} icon={AskIcon} onClick={ask} />
    );
    const tools = link ? (
        <LinkField start={link.start} width={link.width} add={closeLink} close={() => closeLink()} />
    ) : !typable ? (
        <>
            {commentTool}
            {askTool}
        </>
    ) : phone ? (
        <>
            <Control label="Text style" icon={StyleIcon} pressed={menu === "style"} onClick={() => toggle("style")} />
            {bold}
            {words ? (
                <>
                    {linkTool}
                    {commentTool}
                    {askTool}
                </>
            ) : (
                <>
                    <Control
                        label={place?.list === "check" ? "Checklist" : "List"}
                        icon={place?.list === "check" ? ChecksIcon : BulletsIcon}
                        pressed={!!place?.list}
                        onClick={() => run("list")}
                    />
                    {linkTool}
                    <Control label="Add" icon={PlusIcon} pressed={menu === "add"} onClick={() => toggle("add")} />
                    <Control label="Undo" icon={UndoIcon} onClick={() => run("undo")} />
                </>
            )}
        </>
    ) : (
        <>
            <Control
                label="Text style"
                text={style.label}
                more
                pressed={menu === "style"}
                onClick={() => toggle("style")}
            />
            {bold}
            <Control label="Italic" icon={ItalicIcon} pressed={!!place?.italic} onClick={() => run("italic")} />
            {linkTool}
            {commentTool}
            {askTool}
        </>
    );

    // The floating bar sits above the words, or below them where it would hide the line above. It starts where
    // they start, stays inside the page, and leaves with them when they scroll away.
    useLayoutEffect(() => {
        const node = bar.current;
        const paper = body.current?.closest("article")?.getBoundingClientRect();
        const room = scroller()?.getBoundingClientRect();
        if (phone || !node || !place || !paper || !room || !body.current) return;
        const gap = 8;
        const left = Math.max(paper.left + gap, Math.min(place.rect.left, paper.right - node.offsetWidth - gap));
        const above = place.rect.top - node.offsetHeight - gap;
        const below = above < room.top || hidesWords(body.current, above, left, node.offsetWidth, node.offsetHeight);
        node.style.left = `${Math.round(left)}px`;
        node.style.top = `${Math.round(below ? place.end.bottom + gap - 2 : above)}px`;
        const away = !link && (place.end.bottom < room.top || place.rect.top > room.bottom);
        node.style.visibility = away ? "hidden" : "";
    });
    const at = (): CSSProperties => {
        if (!menu && place)
            return {
                left: Math.round(body.current?.getBoundingClientRect().left ?? place.rect.left),
                top: Math.round(place.rect.bottom + 8),
            };
        const opener = bar.current?.getBoundingClientRect();
        if (!opener) return { left: 0, top: 0 };
        const top = Math.round(opener.bottom + (phone ? 0 : 8));
        if (!phone) return { left: opener.left, top };
        // At the page's margin, on the side of its own control.
        const edge = "var(--matron-space-7)";
        return menu === "add" ? { right: edge, top } : { left: edge, top };
    };
    const retitled = otherVersion("title", otherTitle?.who);
    const shown = !!link || (phone && typable ? !!place : words && (typable || !!commentTool || !!askTool));
    useLayoutEffect(() => {
        body.current?.toggleAttribute("data-typing", typable && (shown || titling));
    });
    const toolbar = shown && (
        <div
            ref={bar}
            data-look="new"
            className="mn_DocBar"
            data-floating={!phone || undefined}
            data-reader={!typable || undefined}
            role="toolbar"
            aria-label={typable ? "Format" : "Selected text"}
            onClick={(event) => event.stopPropagation()}
        >
            {tools}
        </div>
    );
    // On a phone the tools take the header's second row while they are wanted.
    const frame = body.current?.closest(".mn_Sheet, .mn_DocsPanel");
    const row = frame?.querySelector(".mn_DocShare_bar") ?? frame?.querySelector(".mn_DocsPanel_version");
    const header = frame?.querySelector(".mn_Sheet_header");
    const inRow = phone && shown;
    useLayoutEffect(() => {
        if (!inRow || !row) return;
        row.setAttribute("data-tools", "");
        return () => row.removeAttribute("data-tools");
    }, [inRow, row]);
    return (
        <>
            {typable ? (
                <div
                    onPointerDownCapture={() => {
                        wasTyping.current = !!live.current?.engine.focused();
                    }}
                    onClick={(event) => {
                        // A tap in the words one is typing puts the caret there; otherwise it can open a comment.
                        if (wasTyping.current) event.stopPropagation();
                    }}
                    onKeyDown={(event) => {
                        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                        // The first Escape leaves the words, the next one the document.
                        event.preventDefault();
                        event.stopPropagation();
                        scroller()?.focus({ preventScroll: true });
                    }}
                    onFocus={() => live.current?.back()}
                    onBlur={() => {
                        if (linking.current) return;
                        setPlace(undefined);
                        setMenu(undefined);
                        live.current?.left();
                    }}
                >
                    {named ? (
                        <div
                            className="mn_DocTitle"
                            data-unquoted=""
                            data-text={title}
                            onFocus={() => setTitling(true)}
                            onBlur={() => setTitling(false)}
                        >
                            <textarea
                                ref={titleField}
                                rows={1}
                                aria-label="Title"
                                placeholder="Title"
                                maxLength={120}
                                autoCapitalize="sentences"
                                enterKeyHint="next"
                                value={title === UNTITLED ? "" : title}
                                onChange={({ target }) => {
                                    // A pasted title is one line, like a typed one.
                                    const next = target.value.replace(/[\r\n]+/g, " ");
                                    setTitle(next);
                                    live.current?.title(next);
                                }}
                                onKeyDown={(event) => {
                                    if (event.nativeEvent.isComposing) return;
                                    const { selectionStart, selectionEnd, value } = event.currentTarget;
                                    const last = selectionStart === value.length && selectionEnd === value.length;
                                    if (event.key !== "Enter" && !(last && /^Arrow(Down|Right)$/.test(event.key)))
                                        return;
                                    event.preventDefault();
                                    live.current?.engine.start();
                                }}
                            />
                        </div>
                    ) : (
                        <h1 className="mn_DocTitle" data-unquoted="">
                            {version.title}
                        </h1>
                    )}
                    {otherTitle && (
                        <div className="mn_DocBoth" data-unquoted="" role="group" aria-label={retitled.says}>
                            <p>
                                <span>{retitled.says}</span>
                                {otherTitle.theirs}
                            </p>
                            <div>
                                {[false, true].map((theirs) => (
                                    <button
                                        key={String(theirs)}
                                        type="button"
                                        className="mn_DocTool"
                                        data-text=""
                                        onClick={() => live.current?.choose("title", theirs)}
                                    >
                                        {theirs ? retitled.use : "Keep mine"}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                    <div ref={host} />
                </div>
            ) : (
                <Paper
                    version={handed === undefined ? version : { title, markdown: handed }}
                    unnamed={named}
                    onTrackerLink={onTrackerLink}
                />
            )}
            {toolbar && (phone ? row && createPortal(toolbar, row) : createPortal(toolbar, document.body))}
            {toolbar &&
                phone &&
                typable &&
                header &&
                createPortal(
                    <div className="mn_DocSaving">
                        <SaveLine path={edit!.path}>{null}</SaveLine>
                    </div>,
                    header,
                )}
            {(menu || !!slash.length) && place && (
                <BlockMenu
                    key={menu ?? "slash"}
                    items={menu === "style" ? STYLES : menu ? BLOCKS : slash}
                    label={menu === "style" ? "Text style" : "Add"}
                    current={menu === "style" ? place.style : undefined}
                    at={at()}
                    pick={pick}
                    close={closeMenu}
                />
            )}
        </>
    );
}
