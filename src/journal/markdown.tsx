/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { toString } from "hast-util-to-string";
import React, {
    Component,
    createContext,
    memo,
    useEffect,
    useContext,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentPropsWithoutRef,
    type CSSProperties,
    type ReactNode,
} from "react";
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps, type Options } from "react-markdown";

import { copyFeedback, useFeedback } from "./feedback";
import { copyText, stripTrailingLineBreaks } from "./clipboard";
import { exceedsMarkdownRenderLimit, markdownParser, renderGfm } from "./markdown-parser";
import { filesDeepLinkHash, handleViewerLinkClick, viewerFilePath } from "./files-link";
import type { Highlighter } from "./highlighter";
import { parseOwnTrackerUrl } from "./link-path";
import { parseContactLink } from "./contact-link";
import { ChatsLookContext, type ChatsSkin } from "./chats-look";
import { TrackerLink } from "./tracker-link-title";
import type { MatronLinkKind, TrackerLinkHandler } from "./types";

export { exceedsMarkdownRenderLimit, MARKDOWN_MAX, MARKDOWN_MAX_LINES } from "./markdown-parser";

// Provided by the new-look surfaces, not by the global Chats preference (which
// can be on even while an old-look item or memory is open).
export const RichTextContext = createContext(false);
export const OwnerLocalFilesContext = createContext(false);

export const HIGHLIGHT_MAX = 30_000;

// highlight.js and the curated grammars live in ./highlighter, loaded on first use so they stay
// out of the first download. The highlight pass starts the load when it meets the first code block
// that names a language, wherever the parser found it (top level, block quote, list item). Until it
// arrives the block renders plain (with its `hljs` class, as before); every MarkdownBody
// re-renders once it has loaded.
let highlighter: Highlighter | null = null;
let highlighterLoad: Promise<void> | null = null;
const highlighterListeners = new Set<() => void>();

export function loadHighlighter(): Promise<void> {
    highlighterLoad ??= import("./highlighter").then(
        (module) => {
            highlighter = module.lowlight;
            for (const listener of highlighterListeners) listener();
        },
        (error: unknown) => {
            // A failed chunk load (offline, a deploy replaced the chunk) leaves code plain;
            // the next message that needs it tries again.
            highlighterLoad = null;
            console.warn("[markdown] code highlighter failed to load", error);
        },
    );
    return highlighterLoad;
}

function subscribeHighlighter(listener: () => void): () => void {
    highlighterListeners.add(listener);
    return () => highlighterListeners.delete(listener);
}

function highlighterReady(): boolean {
    return highlighter !== null;
}

/**
 * The top-level blocks of markdown source (paragraph, list, code, definition, ...) with their
 * source offsets, from the same parser MarkdownBody renders with: a caller can split a text
 * between blocks without cutting a fence or a list in two.
 */
export function markdownBlocks(source: string): { type: string; start: number; end: number }[] {
    const tree = markdownParser.parse(source) as {
        children: { type: string; position?: { start: { offset?: number }; end: { offset?: number } } }[];
    };
    return tree.children.flatMap((node) => {
        const start = node.position?.start.offset;
        const end = node.position?.end.offset;
        return start === undefined || end === undefined ? [] : [{ type: node.type, start, end }];
    });
}

interface MdastNode {
    type: string;
    value?: string;
    alt?: string | null;
    // GFM task-list state lives here, NOT in the child text: true = [x], false = [ ], null/
    // undefined = an ordinary (non-task) list item.
    checked?: boolean | null;
    children?: MdastNode[];
}

// Node types whose children are joined WITHOUT a separator (inline runs + block wrappers
// whose own line break is provided by their block parent).
const INLINE_MDAST_TYPES = new Set([
    "paragraph",
    "heading",
    "emphasis",
    "strong",
    "delete",
    "link",
    "linkReference",
    "tableCell",
    "footnote",
    "footnoteReference",
]);

function mdastToText(node: MdastNode): string {
    switch (node.type) {
        // Literal nodes carry verbatim text — including intraword underscores, escaped
        // punctuation (already unescaped by the parser: `\*` → "*"), inline code, and the full
        // body of a fenced/indented code block.
        case "text":
        case "inlineCode":
        case "code":
        case "html":
            return node.value ?? "";
        case "image":
        case "imageReference":
            return node.alt ?? "";
        case "break":
            return "\n";
        case "thematicBreak":
            return "";
        default:
            break;
    }
    const children = node.children ?? [];
    if (node.type === "table") {
        // Rows on their own lines; cells tab-separated.
        return children.map(mdastToText).join("\n");
    }
    if (node.type === "tableRow") {
        return children.map(mdastToText).join("\t");
    }
    if (INLINE_MDAST_TYPES.has(node.type)) {
        return children.map(mdastToText).join("");
    }
    // Block container (root, list, listItem, blockquote, footnoteDefinition, …): its block
    // children are separated by a blank line.
    const body = children
        .map(mdastToText)
        .filter((part) => part.length > 0)
        .join("\n\n");
    // GFM task-list item: preserve the checkbox marker (state is on listItem.checked, never in
    // the child text) so pasted checklists keep done/todo distinct.
    if (node.type === "listItem" && node.checked != null) {
        return `${node.checked ? "[x]" : "[ ]"} ${body}`;
    }
    return body;
}

/**
 * Reduce Markdown to readable excerpts for previews and quote replies. Walks the parsed mdast and concatenates its text, so
 * technical identifiers with intraword underscores, escaped punctuation, inline code, and
 * fenced-code content survive exactly as rendered.
 */
export function markdownToPlainText(source: string, withoutQuotes = false): string {
    // Above the render budget, MarkdownBody shows the raw text unparsed — Copy agrees with it
    // and skips the parse entirely, so a huge message never wedges the main thread.
    if (exceedsMarkdownRenderLimit(source)) return source;
    const tree = markdownParser.parse(source) as unknown as MdastNode;
    // `withoutQuotes`: the message's own text, not the quotes it opens with (Reply with a quote).
    if (withoutQuotes) tree.children = tree.children?.filter((child) => child.type !== "blockquote");
    return mdastToText(tree)
        .replace(/[^\S\n]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

export interface HighlightNode {
    type: string;
    tagName?: string;
    value?: string;
    properties?: Record<string, unknown>;
    children?: HighlightNode[];
}

function exceedsHighlightMax(node: HighlightNode): boolean {
    let length = 0;
    const pending = [node];
    while (pending.length > 0) {
        const current = pending.pop()!;
        if (current.type === "text") {
            length += current.value?.length ?? 0;
            if (length > HIGHLIGHT_MAX) return true;
        } else if (current.children) {
            pending.push(...current.children);
        }
    }
    return false;
}

function capCodeBlockHighlighting() {
    return (tree: HighlightNode): void => {
        const pending = [tree];
        while (pending.length > 0) {
            const current = pending.pop()!;
            if (current.tagName === "pre") {
                for (const child of current.children ?? []) {
                    if (child.tagName !== "code" || !exceedsHighlightMax(child)) continue;
                    child.properties ??= {};
                    const className = child.properties.className;
                    const classes = Array.isArray(className) ? className : [];
                    if (!classes.includes("no-highlight")) classes.push("no-highlight");
                    child.properties.className = classes;
                }
            }
            if (current.children) pending.push(...current.children);
        }
    };
}

/** A fenced block's language from its `language-x` / `lang-x` class; false when marked `no-highlight`. */
function codeLanguage(className: unknown): string | false | undefined {
    if (!Array.isArray(className)) return undefined;
    let name: string | undefined;
    for (const entry of className) {
        const value = String(entry);
        if (value === "no-highlight" || value === "nohighlight") return false;
        if (!name && value.startsWith("lang-")) name = value.slice(5);
        if (!name && value.startsWith("language-")) name = value.slice(9);
    }
    return name;
}

/**
 * Highlights fenced code that names a language, as rehype-highlight did, against the curated
 * grammars only. rehype-highlight imports lowlight's whole `common` set even when it is handed
 * its own list, which kept about 35 unused grammars in the first download. Blocks that name no
 * language, or one that isn't curated, stay plain.
 */
function highlightCodeBlocks() {
    return (tree: HighlightNode): void => {
        const pending = [tree];
        while (pending.length > 0) {
            const current = pending.pop()!;
            if (current.tagName === "pre") {
                for (const child of current.children ?? []) {
                    if (child.tagName === "code") highlightCodeBlock(child);
                }
            }
            if (current.children) pending.push(...current.children);
        }
    };
}

function highlightCodeBlock(code: HighlightNode): void {
    code.properties ??= {};
    const lang = codeLanguage(code.properties.className);
    if (!lang) return;
    const classes = Array.isArray(code.properties.className) ? code.properties.className : [];
    if (!classes.includes("hljs")) classes.unshift("hljs");
    code.properties.className = classes;
    if (!highlighter) {
        // Idempotent: one fetch however many blocks or messages ask for it.
        void loadHighlighter();
        return;
    }
    if (!highlighter.registered(lang)) return;
    const result = highlighter.highlight(lang, toString(code as Parameters<typeof toString>[0]));
    if (result.children.length > 0) code.children = result.children as HighlightNode[];
}

interface MarkdownBodyProps {
    text: string;
    streaming?: boolean;
    chatMessage?: boolean;
    consentQuote?: boolean;
    label: string;
    // Optional in-app handler for `matron://item/<N>`, `matron://mission/<N>`,
    // `matron://project/<N>` and `matron://convo/<id>` deep links (parseMatronHref). Wired only at
    // the timeline/tracker call sites; where it is absent such a link renders inert (the custom
    // scheme is never handed to the browser).
    onTrackerLink?: TrackerLinkHandler;
    // "document" renders an untrusted markdown FILE (the attachment preview): images never load
    // (they show as their alt text), and only http(s)/mailto links are live — relative paths,
    // fragments and every other scheme render as inert text.
    variant?: "message" | "document";
    /** Shows an `svg` block of a document as a picture. Must be a stable component. */
    drawing?: DocumentDrawing;
    skipHtml?: boolean;
    /** Run after the shared ones. Must be a stable array. */
    remarkPlugins?: Options["remarkPlugins"];
}

/**
 * How a link in a previewed markdown document renders: "external" (opens in a new tab, like chat
 * links) only for absolute http(s) and mailto URLs; everything else — relative paths, `#anchor`,
 * protocol-relative `//host`, custom schemes, an empty href — is "inert" text.
 */
export function documentLinkKind(href: string | undefined): "external" | "inert" {
    if (!href) return "inert";
    return /^(?:https?:\/\/|mailto:)/i.test(href.trim()) ? "external" : "inert";
}

/**
 * Strictly parse an in-app tracker deep link: `matron://item/<N>` or `matron://mission/<N>`, where
 * N is a positive ASCII-decimal integer and there is NOTHING else — no query, fragment, port, or
 * extra path segment. Anything non-conforming returns null and is treated as an ordinary link.
 * Shared by the markdown `a()` renderer and the item-detail link chips so both surfaces accept
 * exactly the same set.
 */
export function parseTrackerHref(href: string): { kind: "item" | "mission"; num: number } | null {
    const match = /^matron:\/\/(item|mission)\/([0-9]+)$/.exec(href);
    if (!match) return null;
    const num = Number(match[2]);
    if (!Number.isSafeInteger(num) || num <= 0) return null;
    return { kind: match[1] as "item" | "mission", num };
}

/**
 * Strictly parse any in-app deep link the markdown renderer activates: the tracker links
 * parseTrackerHref accepts, plus `matron://project/<N>` (same number rule) and
 * `matron://convo/<id>` — the Coordinator's briefings link conversations heavily. A conversation
 * id is one path segment of id characters (letters, digits, `_ . : ~ -`, or %-escapes that decode
 * to them); nothing else may follow it. An https `/u/<name>/<n>` link to this deployment's own
 * origin is a `link` (parseOwnTrackerUrl), so it opens in-app too. Anything else returns null.
 */
export function parseMatronHref(href: string): { kind: MatronLinkKind; target: number | string } | null {
    if (parseOwnTrackerUrl(href)) return { kind: "link", target: href };
    if (parseContactLink(href)) return { kind: "contact", target: href };
    const tracker = parseTrackerHref(href);
    if (tracker) return { kind: tracker.kind, target: tracker.num };
    const project = /^matron:\/\/project\/([0-9]+)$/.exec(href);
    if (project) {
        const num = Number(project[1]);
        return Number.isSafeInteger(num) && num > 0 ? { kind: "project", target: num } : null;
    }
    const convo = /^matron:\/\/convo\/([A-Za-z0-9_.:~%-]{1,256})$/.exec(href);
    if (!convo) return null;
    let id: string;
    try {
        id = decodeURIComponent(convo[1]);
    } catch {
        return null;
    }
    return /^[A-Za-z0-9_.:~-]+$/.test(id) ? { kind: "convo", target: id } : null;
}

/**
 * react-markdown's default URL sanitizer strips any non-safelisted scheme to "" — including our
 * `matron://` in-app deep links, which would arrive at the `a()` renderer as an empty href and
 * render inert BEFORE onTrackerLink could ever fire (F6). Preserve a tracker link ONLY when it
 * passes the SAME parser the `a()` renderer uses (parseTrackerHref) — a looser regex here would
 * preserve links the renderer then rejects (e.g. matron://item/0 or an out-of-range int), which
 * would fall through to an ordinary anchor and leak a live custom-scheme href to the browser.
 * Delegate everything else so javascript:, data:, etc. stay stripped.
 */
function trackerUrlTransform(url: string): string {
    return parseMatronHref(url) ? url : defaultUrlTransform(url);
}

interface LinkifyNode {
    type: string;
    value?: string;
    url?: string;
    title?: string | null;
    children?: LinkifyNode[];
}

/**
 * A bare canonical item deep link in prose: lowercase `matron://item/<N>` with N a positive integer
 * without leading zeros. The lookbehind refuses a match glued to a preceding URL/word character (so
 * `?next=matron://item/5` or `foomatron://item/5` stays text); the lookahead refuses one that runs on
 * into more URL characters (`matron://item/5/x`, `matron://item/5xyz`, `matron://item/5.6`) while
 * still allowing sentence punctuation after it (`…item/5.` / `…item/5)`).
 */
const BARE_ITEM_URL = /(?<![\w/?#&=%~+@.:-])matron:\/\/item\/[1-9][0-9]*(?![\w/?#&=%~+@-]|[.:,;!][\w/?#])/g;

// Subtrees whose text must never be linkified: an existing link (its text and URL are the author's),
// and link references. Code (`inlineCode`/`code`) and raw HTML (`html`) are literal nodes with no
// `text` children, so they are never visited at all.
const NO_LINKIFY_PARENTS = new Set(["link", "linkReference"]);

/** A bare contact invite link (`matron://contact?…`); parseContactLink decides whether it is one. */
const BARE_CONTACT_URL = /(?<![\w/?#&=%~+@.:-])matron:\/\/contact\?[A-Za-z0-9_.:&=-]+/g;

function linkifyText(value: string): LinkifyNode[] | null {
    const out: LinkifyNode[] = [];
    let last = 0;
    const matches = [...value.matchAll(BARE_ITEM_URL), ...value.matchAll(BARE_CONTACT_URL)].sort(
        (a, b) => a.index - b.index,
    );
    for (const match of matches) {
        // Sentence punctuation after a contact link is not part of it.
        const url = match[0].startsWith("matron://contact?") ? match[0].replace(/[.:]+$/, "") : match[0];
        // Same predicates the renderer applies (rejects out-of-range integers, malformed invites).
        if (!parseTrackerHref(url) && !parseContactLink(url)) continue;
        const start = match.index;
        if (start > last) out.push({ type: "text", value: value.slice(last, start) });
        out.push({ type: "link", url, title: null, children: [{ type: "text", value: url }] });
        last = start + url.length;
    }
    if (out.length === 0) return null;
    if (last < value.length) out.push({ type: "text", value: value.slice(last) });
    return out;
}

/**
 * remark plugin: turn a bare canonical `matron://item/<N>` in prose into a link node, so it renders
 * through the same `a()` path as `[#N](matron://item/N)`. GFM's autolink-literal only covers http(s),
 * www and email, and CommonMark autolinks need angle brackets, so without this a note like
 * "the steps are on #68 (matron://item/68)" stays dead text. Only applied where an in-app
 * handler exists. A bare contact invite link (`matron://contact?…`) is linked the same way, so a
 * tap opens its accept sheet. Bare `matron://convo/…` is deliberately left alone.
 */
export function remarkBareItemLinks() {
    return (tree: LinkifyNode): void => {
        const pending: LinkifyNode[] = [tree];
        while (pending.length > 0) {
            const node = pending.pop()!;
            if (!node.children || NO_LINKIFY_PARENTS.has(node.type)) continue;
            const next: LinkifyNode[] = [];
            let changed = false;
            for (const child of node.children) {
                if (
                    child.type === "text" &&
                    (child.value?.includes("matron://item/") || child.value?.includes("matron://contact?"))
                ) {
                    const replaced = linkifyText(child.value);
                    if (replaced) {
                        next.push(...replaced);
                        changed = true;
                        continue;
                    }
                }
                next.push(child);
                pending.push(child);
            }
            if (changed) node.children = next;
        }
    };
}

// Group brackets and adjacent punctuation outside the clickable anchor. Legacy
// link targets use an atomic run, while chat pills flow with the surrounding text.
function keepItemRefPunctuation() {
    return (tree: HighlightNode): void => {
        const pending = [tree];
        while (pending.length) {
            const node = pending.pop()!;
            const children = node.children;
            if (!children) continue;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                pending.push(child);
                if (child.tagName !== "a") continue;
                const href = child.properties?.href;
                if (typeof href !== "string") continue;
                const tracker = parseMatronHref(href);
                if (!tracker || !["item", "mission", "convo", "link"].includes(tracker.kind)) continue;
                const previous = children[i - 1];
                const next = children[i + 1];
                const opening = previous?.type === "text" ? previous.value?.match(/[(\[“‘]+$/u)?.[0] : undefined;
                const closing = next?.type === "text" ? next.value?.match(/^[,.;:!?)\]”’"']+/u)?.[0] : undefined;
                if (!opening && !closing) continue;
                children[i] = {
                    type: "element",
                    tagName: "span",
                    properties: { className: ["mn_ItemRef_run"] },
                    children: [
                        ...(opening ? [{ type: "text", value: opening }] : []),
                        child,
                        ...(closing ? [{ type: "text", value: closing }] : []),
                    ],
                };
                if (closing) {
                    next.value = next.value!.slice(closing.length);
                    if (!next.value) children.splice(i + 1, 1);
                }
                if (opening) {
                    previous.value = previous.value!.slice(0, -opening.length);
                    if (!previous.value) children.splice(--i, 1);
                }
            }
        }
    };
}

/** Draws the source of an `svg` block; `children` is the block as code, for a source it can't draw. */
export type DocumentDrawing = React.ComponentType<{ source: string; children: React.ReactNode }>;

interface CodeBlockProps extends ComponentPropsWithoutRef<"pre">, ExtraProps {
    source: string;
}

function fenceLanguage(node: ExtraProps["node"], source: string): string | undefined {
    const offset = node?.position?.start.offset;
    if (offset === undefined) return undefined;
    const openingLine = source.slice(offset).split(/\r?\n/, 1)[0] ?? "";
    const match = /^ {0,3}(?:`{3,}|~{3,})\s*([^\s`~]+)/.exec(openingLine);
    return match?.[1]?.slice(0, 16);
}

function fencedCodeSource(node: ExtraProps["node"], source: string): string | undefined {
    const start = node?.position?.start.offset;
    const end = node?.position?.end.offset;
    if (start === undefined || end === undefined) return undefined;

    const fencedSource = source.slice(start, end);
    const opening = /^ {0,3}(`{3,}|~{3,})[^\r\n]*(?:\r\n|\n|\r|$)/.exec(fencedSource);
    if (!opening) return undefined;

    const body = fencedSource.slice(opening[0].length);
    const bodyWithoutTerminalEol = body.replace(/(?:\r\n|\n|\r)$/, "");
    const closingLineStart =
        Math.max(bodyWithoutTerminalEol.lastIndexOf("\n"), bodyWithoutTerminalEol.lastIndexOf("\r")) + 1;
    const closingLine = bodyWithoutTerminalEol.slice(closingLineStart);
    const marker = opening[1][0];
    const closing = new RegExp(`^ {0,3}\\${marker}{${opening[1].length},}[\\t ]*$`);

    return closing.test(closingLine) ? body.slice(0, closingLineStart) : body;
}

function CodeBlock({ node, source, children, ...props }: CodeBlockProps): React.ReactElement {
    const raw = fencedCodeSource(node, source) ?? (node ? toString(node) : "");
    const richText = useContext(RichTextContext);
    const language = fenceLanguage(node, source) ?? (richText ? "text" : undefined);
    const feedback = useFeedback();
    const [copyLabel, setCopyLabel] = useState("copy");
    const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const mountedRef = useRef(true);
    const copyOperationRef = useRef(0);

    function clearCopyTimer(): void {
        if (timerRef.current === undefined) return;
        clearTimeout(timerRef.current);
        timerRef.current = undefined;
    }

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            clearCopyTimer();
        };
    }, []);

    async function handleCopy(): Promise<void> {
        const operation = ++copyOperationRef.current;
        clearCopyTimer();
        // A fence's source ends in a line break that isn't part of the code: pasted into an address
        // bar or a shell it becomes a stray %0A or runs the command.
        const copied = await copyText(stripTrailingLineBreaks(raw));
        if (!mountedRef.current || operation !== copyOperationRef.current) return;
        if (feedback) {
            feedback(copyFeedback(copied));
            return;
        }
        setCopyLabel(copied ? "copied" : "copy failed");
        clearCopyTimer();
        timerRef.current = setTimeout(() => {
            setCopyLabel("copy");
            timerRef.current = undefined;
        }, 1_500);
    }

    return (
        <pre {...props} className="mj_CodeBlock">
            <span className="mj_CodeBlock_header">
                {language ? <span className="mj_CodeBlock_lang">{language}</span> : null}
                <button className="mj_CodeBlock_copy" type="button" aria-label="Copy code" onClick={handleCopy}>
                    {richText && copyLabel === "copy" ? "Copy code" : copyLabel}
                </button>
            </span>
            {children}
        </pre>
    );
}

// Components for a previewed markdown FILE. Nothing here can make the browser fetch: there is no
// <img> at all (an image shows as its alt text, or its URL when it has none), and a link is a live
// anchor only for http(s)/mailto. Raw HTML is never rendered (no rehype-raw), so `<img>` in the
// source stays out of the DOM too.
// Docs passes `Drawing`, which shows an `svg` block as a picture; elsewhere it stays code.
function documentComponentsFor(
    source: string,
    onTrackerLink?: TrackerLinkHandler,
    Drawing?: DocumentDrawing,
    ownerLocalFiles?: boolean,
): Components {
    const shared = componentsFor(source);
    return {
        ...shared,
        ol: OrderedList,
        ...(Drawing && {
            pre(props) {
                const code = <CodeBlock {...props} source={source} />;
                if (fenceLanguage(props.node, source)?.toLowerCase() !== "svg") return code;
                return <Drawing source={props.node ? toString(props.node) : ""}>{code}</Drawing>;
            },
        }),
        a({ node: _node, href, children }) {
            if (ownerLocalFiles && viewerFilePath(href)) return <>{children}</>;
            if (onTrackerLink && href?.startsWith("matron://")) {
                const route = parseMatronHref(href);
                if (route)
                    return (
                        <button
                            type="button"
                            className="mn_DocsRoute"
                            onClick={() => onTrackerLink(route.kind, route.target)}
                        >
                            {children}
                        </button>
                    );
            }
            if (documentLinkKind(href) === "inert") return <span className="mj_MdLinkInert">{children}</span>;
            return (
                <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                    {children}
                </a>
            );
        },
        img({ node: _node, src, alt }) {
            const text = alt || (typeof src === "string" ? src : "") || "image";
            return (
                <span className="mj_MdImageAlt" title={typeof src === "string" ? src : undefined}>
                    {text}
                </span>
            );
        },
    };
}

/** The text inside a rendered element (hast), for reading what a link's text says. */
function hastText(node: unknown): string {
    if (!node || typeof node !== "object") return "";
    const value = (node as { value?: unknown }).value;
    if (typeof value === "string") return value;
    const children = (node as { children?: unknown }).children;
    return Array.isArray(children) ? children.map(hastText).join("") : "";
}

/** Whose number a tracker link names: `user` from an https link, null for an own-number one. */
function trackerLinkNumber(
    tracker: { kind: MatronLinkKind; target: number | string },
    href: string,
): { user: string | null; num: number } | null {
    if (tracker.kind === "link") {
        const link = parseOwnTrackerUrl(href);
        return link ? { user: link.user, num: link.num } : null;
    }
    if (tracker.kind === "convo" || typeof tracker.target !== "number") return null;
    return { user: null, num: tracker.target };
}

const isModifiedClick = (event: React.MouseEvent): boolean =>
    event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/**
 * True for a root-relative path that resolves to this page's origin. Browsers
 * read a leading "/\" like "//", so both are rejected before resolving.
 */
export function isSameOriginImage(src: string): boolean {
    if (!/^\/(?![/\\])/.test(src)) return false;
    try {
        return new URL(src, window.location.href).origin === window.location.origin;
    } catch {
        return false;
    }
}

function OrderedList({ node, start, ...props }: ComponentPropsWithoutRef<"ol"> & ExtraProps) {
    // Count direct list items only. HAST includes whitespace between them.
    const count = node?.children.filter((child) => child.type === "element").length ?? 0;
    const last = (start ?? 1) + count - 1;
    const extraDigits = String(last).length - 1;
    const style = {
        ...(extraDigits > 0 && { "--mn-list-extra-digits": extraDigits }),
        // For a page that draws its own numbers.
        ...((start ?? 1) !== 1 && { "--mn-list-before": start! - 1 }),
    } as CSSProperties;
    return <ol {...props} start={start} style={style} />;
}

function componentsFor(
    source: string,
    onTrackerLink?: TrackerLinkHandler,
    skin?: ChatsSkin,
    richText = false,
    // Where the new look is on, a link to a numbered record is its pill in any prose, not only in chat messages.
    pillSkin: ChatsSkin | undefined = skin,
    consentQuote = false,
    ownerLocalFiles = false,
) {
    // Keep short single-word cells (including hyphenated identifiers) atomic. Longer
    // cells can shrink and wrap naturally, so only a truly wide table scrolls.
    const cell =
        (Tag: "th" | "td") =>
        ({ node, ...props }: ComponentPropsWithoutRef<"td"> & ExtraProps) => (
            <Tag
                {...props}
                className={node && /^\S{1,12}$/.test(hastText(node).trim()) ? "mn_MarkdownCellAtomic" : props.className}
            />
        );
    return {
        th: cell("th"),
        td: cell("td"),
        ...(richText ? { ol: OrderedList } : {}),
        // Every rendered table scrolls sideways inside its own region, in either look, so a
        // wide table never squeezes its columns or stretches the message.
        table({ node: _node, ...props }) {
            return (
                <div className="mn_MarkdownTable" role="region" tabIndex={0} aria-label="Scrollable table">
                    <table {...props} />
                </div>
            );
        },
        pre(props) {
            if (consentQuote && props.node) {
                const language = fenceLanguage(props.node, source);
                const start = props.node.position?.start.offset;
                const raw = fencedCodeSource(props.node, source);
                // Older journals left the reason's fence unlabelled.
                const legacyReason =
                    start !== undefined &&
                    !language &&
                    /(?:^|\n)\*\*Why, in [^\n]+\*\*\s*$/.test(source.slice(0, start));
                if (raw !== undefined && (language === "text" || legacyReason)) {
                    return <blockquote className="mj_LiteralQuote">{stripTrailingLineBreaks(raw)}</blockquote>;
                }
            }
            return <CodeBlock {...props} source={source} />;
        },
        code({ node: _node, className, children }) {
            const isBlock = className?.split(/\s+/).some((name) => name === "hljs" || name.startsWith("language-"));
            return isBlock ? (
                <code className={className}>{children}</code>
            ) : (
                <code className="mj_InlineCode">{children}</code>
            );
        },
        a({ node, href, children, ...props }) {
            if (ownerLocalFiles && viewerFilePath(href)) return <>{children}</>;
            const tracker = href !== undefined ? parseMatronHref(href) : null;
            // An https link is a working web link where there is no in-app handler; only the
            // custom scheme has to render inert.
            if (tracker && (onTrackerLink || tracker.kind !== "link")) {
                // With a handler, a matron:// link becomes a real in-app link (tap opens the
                // tracker surface). Without one it renders inert — never navigate the browser to
                // the custom scheme.
                if (!onTrackerLink) return <a {...props}>{children}</a>;
                const target = trackerLinkNumber(tracker, href!);
                const anchor = {
                    ...props,
                    href,
                    className: "mj_TrackerLink",
                    onClick: (clickEvent: React.MouseEvent<HTMLAnchorElement>) => {
                        // A modified click on an https link keeps the browser's own meaning
                        // (new tab, new window).
                        if (tracker.kind === "link" && isModifiedClick(clickEvent)) return;
                        clickEvent.preventDefault();
                        onTrackerLink(tracker.kind, tracker.target);
                    },
                };
                if (target) {
                    // Keyed by its target, so a re-rendered link never shows the previous one's chip.
                    return (
                        <TrackerLink
                            key={`${target.user ?? ""}/${target.num}`}
                            user={target.user}
                            num={target.num}
                            linkText={hastText(node)}
                            ItemRef={pillSkin?.ItemRef}
                            anchor={anchor}
                        >
                            {children}
                        </TrackerLink>
                    );
                }
                return (
                    <a {...anchor}>
                        {tracker.kind === "convo" && skin ? (
                            <skin.ItemRef
                                kind="convo"
                                title={hastText(node) === href ? String(tracker.target) : hastText(node)}
                            />
                        ) : (
                            children
                        )}
                    </a>
                );
            }
            // File links preview in place; modified clicks retain the original anchor behaviour.
            const filePath = viewerFilePath(href);
            if (filePath) {
                return (
                    <a
                        {...props}
                        href={href}
                        {...(!filesDeepLinkHash(href) ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}
                        onClick={(clickEvent) => handleViewerLinkClick(clickEvent, filePath)}
                    >
                        {children}
                    </a>
                );
            }
            const external = href !== undefined && /^(?:https?:|mailto:|\/\/)/i.test(href);
            return (
                <a
                    {...props}
                    {...(href ? { href } : {})}
                    {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}
                >
                    {children}
                </a>
            );
        },
        img({ node: _node, src, alt, title }) {
            // Only same-origin images draw inline: the page CSP blocks remote
            // images, and loading them would leak reads to third parties.
            // Document previews have their own inert image renderer.
            if (richText && src && isSameOriginImage(src)) {
                return (
                    <img
                        className="mn_MarkdownImage"
                        src={src}
                        alt={alt ?? ""}
                        title={title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                    />
                );
            }
            return (
                <a href={src} target="_blank" rel="noopener noreferrer nofollow">
                    {alt || src}
                </a>
            );
        },
    } satisfies Components;
}

interface MarkdownErrorBoundaryProps extends MarkdownBodyProps {
    children: ReactNode;
}

interface MarkdownErrorBoundaryState {
    hasError: boolean;
}

class MarkdownErrorBoundary extends Component<MarkdownErrorBoundaryProps, MarkdownErrorBoundaryState> {
    public state: MarkdownErrorBoundaryState = { hasError: false };

    public static getDerivedStateFromError(): MarkdownErrorBoundaryState {
        return { hasError: true };
    }

    public componentDidCatch(err: Error): void {
        if (this.props.label !== "document")
            console.error("[markdown] render failed", { label: this.props.label, err });
    }

    public componentDidUpdate(previous: MarkdownErrorBoundaryProps): void {
        if (this.state.hasError && previous.text !== this.props.text) {
            this.setState({ hasError: false });
        }
    }

    public render(): ReactNode {
        if (this.state.hasError) {
            return (
                <div className="mj_MessageText mj_MarkdownRaw" title="markdown render failed — showing raw text">
                    {this.props.text}
                </div>
            );
        }
        return this.props.children;
    }
}

function MarkdownBodyComponent({
    text,
    streaming = false,
    label,
    onTrackerLink,
    variant = "message",
    drawing,
    skipHtml,
    chatMessage = false,
    consentQuote = false,
    remarkPlugins,
}: MarkdownBodyProps): React.ReactElement {
    const isDocument = variant === "document";
    const skin = useContext(ChatsLookContext);
    const richText = useContext(RichTextContext);
    const ownerLocalFiles = useContext(OwnerLocalFilesContext);
    // Re-render once the highlighter arrives; the props-only memo below does not block this.
    useSyncExternalStore(subscribeHighlighter, highlighterReady, highlighterReady);
    if (exceedsMarkdownRenderLimit(text)) {
        return <div className="mj_MessageText mj_MarkdownRaw">{text}</div>;
    }

    const urlTransform = onTrackerLink ? trackerUrlTransform : defaultUrlTransform;
    const components = componentsFor(
        text,
        onTrackerLink,
        chatMessage ? skin : undefined,
        richText && !isDocument,
        skin,
        consentQuote,
        ownerLocalFiles,
    );
    const markdown =
        skin && chatMessage && !isDocument
            ? skin.withBlockedLinks(components, urlTransform)
            : {
                  components: isDocument
                      ? documentComponentsFor(text, onTrackerLink, drawing, ownerLocalFiles)
                      : components,
                  urlTransform,
              };
    return (
        <MarkdownErrorBoundary text={text} streaming={streaming} label={label}>
            <ReactMarkdown
                skipHtml={skipHtml ?? (isDocument && onTrackerLink !== undefined)}
                remarkPlugins={[
                    renderGfm,
                    ...(onTrackerLink && !isDocument ? [remarkBareItemLinks] : []),
                    ...(remarkPlugins ?? []),
                ]}
                rehypePlugins={[
                    ...(streaming ? [] : [capCodeBlockHighlighting, highlightCodeBlocks]),
                    ...((richText || (skin && chatMessage)) && onTrackerLink && !isDocument
                        ? [keepItemRefPunctuation]
                        : []),
                ]}
                {...markdown}
            >
                {text}
            </ReactMarkdown>
        </MarkdownErrorBoundary>
    );
}

export const MarkdownBody = memo(
    MarkdownBodyComponent,
    (previous, next) =>
        previous.text === next.text &&
        previous.streaming === next.streaming &&
        previous.label === next.label &&
        previous.skipHtml === next.skipHtml &&
        previous.variant === next.variant &&
        previous.drawing === next.drawing &&
        previous.chatMessage === next.chatMessage &&
        previous.consentQuote === next.consentQuote &&
        previous.remarkPlugins === next.remarkPlugins &&
        (previous.variant !== "document" || previous.onTrackerLink === next.onTrackerLink),
);
