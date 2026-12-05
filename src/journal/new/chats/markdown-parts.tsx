/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import React from "react";
import type { Components, ExtraProps, UrlTransform } from "react-markdown";

import { BlockedLink } from "./BlockedLink";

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
