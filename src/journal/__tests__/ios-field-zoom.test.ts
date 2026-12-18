/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

import { fieldZoomGuard, installFieldZoomGuard, limitViewportScale } from "../ios-field-zoom";

const UA = {
    iphoneSafari:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
    iphoneChrome:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    iphoneFirefox:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
    // An app's embedded web view: no Safari/ token.
    iphoneWebView:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
    // iPadOS asks for desktop sites with a Mac user agent; the touch screen gives it away.
    ipadSafari:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
    android:
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    desktopChrome:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};
const env = (userAgent: string, maxTouchPoints = 5, standalone = false) => ({ userAgent, maxTouchPoints, standalone });

describe("fieldZoomGuard", () => {
    it("limits the viewport only in Safari on iOS and iPadOS", () => {
        expect(fieldZoomGuard(env(UA.iphoneSafari))).toBe("viewport");
        expect(fieldZoomGuard(env(UA.ipadSafari, 5))).toBe("viewport");
    });

    it("limits it in the installed app, whatever its user agent", () => {
        expect(fieldZoomGuard(env(UA.iphoneWebView, 5, true))).toBe("viewport");
    });

    it("leaves other iOS browsers and in-app web views alone: they may honour the limit for pinch", () => {
        expect(fieldZoomGuard(env(UA.iphoneChrome))).toBeNull();
        expect(fieldZoomGuard(env(UA.iphoneFirefox))).toBeNull();
        expect(fieldZoomGuard(env(UA.iphoneWebView))).toBeNull();
    });

    it("needs nothing off iOS, where focus never zooms", () => {
        expect(fieldZoomGuard(env(UA.android))).toBe("none");
        expect(fieldZoomGuard(env(UA.desktopChrome, 0))).toBe("none");
        // A Mac without a touch screen is a Mac.
        expect(fieldZoomGuard(env(UA.ipadSafari, 0))).toBe("none");
    });
});

describe("installFieldZoomGuard", () => {
    const VIEWPORT = "width=device-width, initial-scale=1, viewport-fit=cover";
    beforeEach(() => {
        document.head.innerHTML = `<meta name="viewport" content="${VIEWPORT}">`;
        delete document.documentElement.dataset.fieldZoom;
    });
    const meta = () => document.querySelector<HTMLMetaElement>('meta[name="viewport"]')!.content;

    it("adds maximum-scale=1 on iOS Safari and marks 13px fields safe", () => {
        expect(installFieldZoomGuard(document, env(UA.iphoneSafari))).toBe(true);
        expect(meta()).toBe(`${VIEWPORT}, maximum-scale=1`);
        expect(document.documentElement.dataset.fieldZoom).toBe("safe");
    });

    it("never touches the viewport on Android", () => {
        expect(installFieldZoomGuard(document, env(UA.android))).toBe(true);
        expect(meta()).toBe(VIEWPORT);
        expect(document.documentElement.dataset.fieldZoom).toBe("safe");
    });

    it("keeps 16px fields where the limit is not safe", () => {
        expect(installFieldZoomGuard(document, env(UA.iphoneChrome))).toBe(false);
        expect(meta()).toBe(VIEWPORT);
        expect(document.documentElement.dataset.fieldZoom).toBeUndefined();
    });

    it("does nothing when switched off", () => {
        expect(installFieldZoomGuard(document, env(UA.iphoneSafari), false)).toBe(false);
        expect(meta()).toBe(VIEWPORT);
        expect(document.documentElement.dataset.fieldZoom).toBeUndefined();
    });

    it("adds the limit once", () => {
        expect(limitViewportScale(`${VIEWPORT}, maximum-scale=1`)).toBe(`${VIEWPORT}, maximum-scale=1`);
    });
});
