/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { unreadChats, unreadTotal } from "../notifications";

const chats = [
    { id: "a", unread_count: 5 },
    { id: "b", unread_count: 2 },
    { id: "c", unread_count: 0 },
    { id: "d", unread_count: 0 },
    { id: "archived", unread_count: 9 },
];

test("counts chats with something unread, not the messages in them", () => {
    const archived = new Set(["archived"]);
    expect(unreadTotal(chats, archived, new Set())).toBe(7);
    expect(unreadChats(chats, archived, new Set())).toBe(2);
});

test("a chat marked unread by hand counts once", () => {
    expect(unreadChats(chats, new Set(["archived"]), new Set(["c"]))).toBe(3);
});
