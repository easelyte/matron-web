/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export const ASK_COORDINATOR = "Ask my Coordinator about this";

export function isPeopleChatConsent(kind: string | null | undefined): boolean {
    return kind === "people_chat" || kind === "people_chat_card";
}

export function unquotePeopleText(body: string): string {
    return body
        .split("\n")
        .map((line) => line.replace(/^> ?/, "").replace(/\\([\\`*_~![\]()<>#|&])/g, "$1"))
        .join("\n");
}

export function PeopleChatQuote({ body }: { body: string }) {
    return (
        <blockquote dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {unquotePeopleText(body)}
        </blockquote>
    );
}
