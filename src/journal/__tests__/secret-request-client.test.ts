/** @jest-environment node */
/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { readSecret, sendSecret } from "../tracker/secret-request-client";

const href = "https://box-a.example.com/secret?token=fixture";
const signal = new AbortController().signal;

afterEach(() => jest.restoreAllMocks());

it("uses the exact link with a credentialless preflighted GET and maps only the needed metadata", async () => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({
            label: "Signing configuration",
            token: "fixture",
            multiline: true,
            context: "",
            expires_at: 123000,
            conversation_url: "https://example.com",
        }),
    );
    expect(await readSecret(href, signal)).toEqual({
        label: "Signing configuration",
        token: "fixture",
        multiline: true,
        expiresAt: 123000,
    });
    expect(fetch).toHaveBeenCalledWith(href, {
        method: "GET",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        credentials: "omit",
        redirect: "manual",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: expect.any(AbortSignal),
    });
});

it.each([
    [new Response("<form/>"), "legacy"],
    [Response.json({ label: "Missing token" }), "legacy"],
    [Response.json({ code: "answered" }, { status: 409 }), "answered"],
    [Response.json({ code: "expired" }, { status: 403 }), "expired"],
    [Response.json({ error: "fixture internal text" }, { status: 502 }), "retry"],
    [Response.json({ error: "fixture internal text" }, { status: 400 }), "HTTP 400"],
    [Response.redirect(href, 307), "redirect"],
])("handles failed or terminal reads", async (response, result) => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(response);
    expect(await readSecret(href, signal)).toBe(result);
});

it.each([
    [Response.json({ ok: true }), "sent"],
    [new Response("<form/>"), "retry"],
    [Response.json({}, { status: 409 }), "answered"],
    [Response.json({}, { status: 403 }), "expired"],
    [new Response(null, { status: 413 }), "toolarge"],
    [Response.redirect(href, 307), "redirect"],
    [Response.json({ error: "fixture internal text" }, { status: 502 }), "retry"],
])("posts only the token and unchanged value and maps the result", async (response, result) => {
    const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(response);
    const value = "  fixture\nvalue  ";
    expect(await sendSecret(href, "fixture", value, signal)).toBe(result);
    expect(fetch).toHaveBeenCalledWith(
        href,
        expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ token: "fixture", value }),
            credentials: "omit",
            redirect: "manual",
            cache: "no-store",
            referrerPolicy: "no-referrer",
        }),
    );
});

it.each([
    [Response.json({ token: "fixture", label: "Webhook secret" }), "fallback"],
    [Response.json({}, { status: 409 }), "answered"],
    [Response.json({}, { status: 410 }), "expired"],
])("rechecks the viewer after a POST transport failure", async (response, result) => {
    const fetch = jest
        .spyOn(globalThis, "fetch")
        .mockRejectedValueOnce(new TypeError("fetch failed"))
        .mockResolvedValueOnce(response);
    expect(await sendSecret(href, "fixture", "fixture value", signal)).toBe(result);
    expect(fetch).toHaveBeenLastCalledWith(href, expect.objectContaining({ method: "GET" }));
    expect(fetch.mock.calls[1][1]?.body).toBeUndefined();
});
