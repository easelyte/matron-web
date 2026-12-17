/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import type { TrackerItem, TrackerLink } from "../types";

export function isSecretRequest(item: TrackerItem): boolean {
    return (
        item.state === "open" &&
        item.kind === "question" &&
        item.created_by === "agent" &&
        item.contributor == null &&
        !!item.origin_convo_id &&
        item.labels.includes("secret")
    );
}

export function isHttpsSecretHref(href: string): boolean {
    return /^https:\/\/[^/]/i.test(href) && URL.canParse(href);
}

export function secretRequestLink(item: TrackerItem): TrackerLink | undefined {
    const link = item.links.find(({ title }) => title === "Enter secret");
    return link && isHttpsSecretHref(link.url) ? link : undefined;
}

export function trustedSecretUrl(link: TrackerLink, origins: unknown): URL | undefined {
    if (!Array.isArray(origins)) return undefined;
    const url = new URL(link.url);
    if (
        url.protocol === "https:" &&
        url.pathname === "/secret" &&
        url.searchParams.get("token") &&
        !url.username &&
        !url.password &&
        !url.hash &&
        origins.includes(url.origin)
    )
        return url;
    return undefined;
}
