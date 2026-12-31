/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readLastChoices, remembersLastChoices, setRememberLastChoices, writeLastChoices } from "../new-session";

const session = { serverUrl: "https://journal.example", userId: 2, deviceId: 1, username: "alice", token: "t" };

afterEach(() => {
    jest.restoreAllMocks();
    localStorage.clear();
});

it("scopes the preference and choices by server, user and box", () => {
    const otherUser = { ...session, userId: 3 };
    const otherServer = { ...session, serverUrl: "https://other.example" };
    expect(remembersLastChoices(session)).toBe(false);
    setRememberLastChoices(session, true);
    expect(remembersLastChoices(otherUser)).toBe(false);
    expect(remembersLastChoices(otherServer)).toBe(false);
    setRememberLastChoices(otherUser, true);
    setRememberLastChoices(otherServer, true);
    writeLastChoices(session, 10, { agent: "codex", folder: "/srv/project" });
    expect(readLastChoices(session, 10)).toEqual({ agent: "codex", folder: "/srv/project" });
    expect(readLastChoices(session, 11)).toBeUndefined();
    expect(readLastChoices(otherUser, 10)).toBeUndefined();
    expect(readLastChoices(otherServer, 10)).toBeUndefined();
});

it("tolerates malformed or blocked local storage", () => {
    setRememberLastChoices(session, true);
    const key = "matron.lastChoices:https%3A%2F%2Fjournal.example:2:10";
    localStorage.setItem(key, "{");
    expect(readLastChoices(session, 10)).toBeUndefined();
    localStorage.setItem(key, '{"agent":"bad","model":1,"effort":[],"folder":{}}');
    expect(readLastChoices(session, 10)).toEqual({});
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("Blocked");
    });
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("Blocked");
    });
    expect(remembersLastChoices(session)).toBe(false);
    expect(readLastChoices(session, 10)).toBeUndefined();
    expect(() => setRememberLastChoices(session, false)).not.toThrow();
});
