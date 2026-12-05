/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import type { Components, ExtraProps, UrlTransform } from "react-markdown";

import type { MatronLinkKind } from "../../types";
import { BlockedLink } from "./BlockedLink";

interface PunctuationNode {
    type: string;
    tagName?: string;
    value?: string;
    properties?: Record<string, unknown>;
    children?: PunctuationNode[];
}

// Keep immediately adjacent closing punctuation outside the anchor, but on the
// same line as an atomic item chip. Own web links may resolve to other record kinds;
// CSS only applies nowrap when the rendered link actually contains an item chip.
export function keepItemRefPunctuation(parseMatronHref: (href: string) => { kind: MatronLinkKind } | null) {
    return (tree: PunctuationNode): void => {
        const pending = [tree];
        while (pending.length > 0) {
            const node = pending.pop()!;
            if (!node.children) continue;
            const children = node.children;
            for (let i = 0; i < children.length; i++) {
                const child = children[i];
                pending.push(child);
                const next = children[i + 1];
                if (child.tagName !== "a" || next?.type !== "text") continue;
                const href = child.properties?.href;
                if (typeof href !== "string") continue;
                const tracker = parseMatronHref(href);
                if (tracker?.kind !== "item" && tracker?.kind !== "link") continue;
                const punctuation = next.value?.match(/^[,.;:!?)\]”’"']+/u)?.[0];
                if (!punctuation) continue;
                const rest = next.value!.slice(punctuation.length);
                children[i] = {
                    type: "element",
                    tagName: "span",
                    properties: { className: ["mn_ItemRef_run"] },
                    children: [child, { type: "text", value: punctuation }],
                };
                if (rest) next.value = rest;
                else children.splice(i + 1, 1);
            }
        }
    };
}

/** Pair the link renderer and URL transform for one Markdown render. The shared transform
 * still decides which destinations are safe; rejected ones are retained only as display data. */
export function withBlockedLinks(
    components: Components & { a: React.ComponentType<React.ComponentPropsWithoutRef<"a"> & ExtraProps> },
    safeTransform: UrlTransform,
): { components: Components; urlTransform: UrlTransform } {
    const blockedUrls = new WeakMap<object, string>();
    const Anchor = components.a;
    return {
        urlTransform(url, key, node) {
            const safe = safeTransform(url, key, node);
            if (node.tagName === "a" && key === "href" && url && !safe) blockedUrls.set(node, url);
            return safe;
        },
        components: {
            ...components,
            a(props) {
                const blocked = props.node && blockedUrls.get(props.node);
                return blocked ? <BlockedLink url={blocked}>{props.children}</BlockedLink> : <Anchor {...props} />;
            },
        },
    };
}
