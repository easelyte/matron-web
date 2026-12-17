/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export interface SecretDetails {
    label: string;
    token: string;
    multiline: boolean;
    context?: string;
    expiresAt?: number;
}

export type SecretFailure =
    "answered" | "expired" | "toolarge" | "retry" | "fallback" | "legacy" | "redirect" | `HTTP ${number}`;

async function request(url: string, signal: AbortSignal, body?: { token: string; value: string }): Promise<Response> {
    return fetch(url, {
        method: body ? "POST" : "GET",
        // Preflight even the first read so viewers lacking the CORS grant fall back before entry.
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        ...(body && { body: JSON.stringify(body) }),
        credentials: "omit",
        // A manual redirect is opaque, but distinguishable from a failed CORS preflight.
        redirect: "manual",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
}

async function failure(response: Response): Promise<SecretFailure | undefined> {
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) return "redirect";
    const data = await response.json().catch(() => undefined);
    if (data?.code === "answered" || response.status === 409) return "answered";
    if (data?.code === "expired" || response.status === 410) return "expired";
    if (data?.code === "too_large" || response.status === 413) return "toolarge";
    return response.ok ? undefined : response.status >= 500 ? "retry" : `HTTP ${response.status}`;
}

export async function readSecret(url: string, signal: AbortSignal): Promise<SecretDetails | SecretFailure> {
    try {
        const response = await request(url, signal);
        if (response.status !== 200) return (await failure(response)) ?? "legacy";
        const data = await response.json().catch(() => undefined);
        if (typeof data?.label !== "string" || typeof data.token !== "string" || !data.token) return "legacy";
        return {
            label: data.label,
            token: data.token,
            multiline: data.multiline === true,
            context: typeof data.context === "string" && data.context ? data.context : undefined,
            expiresAt: Number.isFinite(data.expires_at) ? data.expires_at : undefined,
        };
    } catch {
        return "fallback";
    }
}

export async function sendSecret(
    url: string,
    token: string,
    value: string,
    signal: AbortSignal,
): Promise<"sent" | SecretFailure> {
    const response = await request(url, signal, { token, value }).catch(() => undefined);
    if (!response) {
        if (signal.aborted) return "retry";
        const latest = await readSecret(url, signal);
        return latest === "answered" || latest === "expired" ? latest : "fallback";
    }
    if (response.status === 200) {
        const data = await response.json().catch(() => undefined);
        return data?.ok === true ? "sent" : "retry";
    }
    // The bridge uses 403 for both invalid and expired capabilities.
    const result = await failure(response);
    return result === "HTTP 403" ? "expired" : (result ?? "retry");
}
