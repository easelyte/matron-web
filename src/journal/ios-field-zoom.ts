/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

/*
 * iOS zooms the page into a text field set under 16px when it takes focus, and stays zoomed.
 * controls.pcss avoids that by giving every phone field 16px, which makes a field's text bigger
 * than the 13px body around it. A field can be set at body size where focus cannot zoom:
 *
 * - not iOS: no other phone browser zooms into a focused field;
 * - Safari on iOS, and the installed (home-screen) app: here `maximum-scale=1` in the viewport
 *   stops the focus zoom, while pinch-zoom keeps working, because Safari ignores the viewport's
 *   scale limits for the user's own pinch since iOS 10. That is why this is not the global
 *   maximum-scale that controls.pcss rejects: it never reaches a browser that would honour the
 *   limit for pinch too (other iOS browsers and in-app web views can), and Android never gets it.
 *
 * Where a 13px field is safe, the root gets data-field-zoom="safe", and a field opts in to body
 * size under that attribute (the secret entry sheet). Everywhere else fields stay at 16px.
 */

/** Easy revert: false leaves the viewport alone and every field at 16px on phones. */
export const FIELD_ZOOM_GUARD = true;

/** Safari's own engine on iOS; other iOS browsers and in-app views name themselves. */
const OTHER_IOS_BROWSER = /\b(?:CriOS|FxiOS|EdgiOS|OPiOS|GSA|DuckDuckGo|YaBrowser)\//;

export interface FieldZoomEnvironment {
    userAgent: string;
    /** navigator.maxTouchPoints: iPadOS reports a Mac user agent with a touch screen. */
    maxTouchPoints: number;
    /** The installed app (see runsInstalled in app-worker.ts). */
    standalone: boolean;
}

export function isIos({ userAgent, maxTouchPoints }: FieldZoomEnvironment): boolean {
    return /\b(?:iPhone|iPad|iPod)\b/.test(userAgent) || (/\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1);
}

/**
 * How a 13px field is kept from zooming: "none" off iOS (nothing zooms), "viewport" on iOS
 * Safari and the installed app (the viewport limit), or null where it is not safe.
 */
export function fieldZoomGuard(env: FieldZoomEnvironment): "none" | "viewport" | null {
    if (!isIos(env)) return "none";
    if (env.standalone) return "viewport";
    return /\bSafari\//.test(env.userAgent) && !OTHER_IOS_BROWSER.test(env.userAgent) ? "viewport" : null;
}

/** Adds maximum-scale=1 to the viewport meta, once. */
export function limitViewportScale(content: string): string {
    return /maximum-scale/.test(content) ? content : `${content}, maximum-scale=1`;
}

/** Runs once at startup. Returns whether 13px fields are safe on this page. */
export function installFieldZoomGuard(doc: Document, env: FieldZoomEnvironment, enabled = FIELD_ZOOM_GUARD): boolean {
    if (!enabled) return false;
    const guard = fieldZoomGuard(env);
    if (guard === null) return false;
    if (guard === "viewport") {
        const meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
        if (!meta) return false;
        meta.content = limitViewportScale(meta.content);
    }
    doc.documentElement.dataset.fieldZoom = "safe";
    return true;
}
