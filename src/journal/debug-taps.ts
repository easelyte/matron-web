/*
Copyright 2026 Matron Contributors.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
Please see LICENSE files in the repository root for full details.
*/

export function installDebugTaps(): void {
    const panel = document.createElement("pre");
    panel.id = "matron-debug-taps";
    panel.setAttribute("aria-hidden", "true");
    panel.style.cssText =
        "position:fixed;bottom:env(safe-area-inset-bottom);left:0;right:0;max-height:35vh;overflow:hidden;" +
        "z-index:2147483647;pointer-events:none;margin:0;padding:4px;background:var(--matron-surface-raised);color:var(--matron-text-primary);" +
        "font:9px/1.25 monospace;white-space:pre-wrap;overflow-wrap:anywhere;transform:translateZ(0)";
    document.body.append(panel);
    const taps: string[] = [];
    const errors: string[] = [];
    const draw = (): void => {
        // Keep the most recent evidence visible even if long class names wrap.
        panel.textContent = [
            "Tap diagnostics (newest first)",
            ...errors.slice().reverse(),
            ...taps.slice().reverse(),
        ].join("\n");
    };
    const time = (): string => new Date().toISOString().slice(11, 23);
    // Markdown can supply IDs (footnotes) and classes (code languages).
    // Only retain tokens in the app's own namespaces.
    const safeToken = (token: string): string => (/^(?:mj|mn|mx)_[A-Za-z0-9_-]+$/.test(token) ? token : "…");
    const describe = (target: EventTarget | null): string =>
        target instanceof Element
            ? [
                  target.localName,
                  target.id && "#" + safeToken(target.id),
                  ...Array.from(target.classList, (c) => "." + safeToken(c)),
              ]
                  .filter(Boolean)
                  .join("")
            : "-";
    const capture = (event: Event): void => {
        const point = event.type === "touchend" ? (event as TouchEvent).changedTouches[0] : (event as MouseEvent);
        if (!point) return;
        const line = `${time()} ${event.type} ${Math.round(point.clientX)},${Math.round(point.clientY)} target=${describe(event.target)} hit=${describe(document.elementFromPoint(point.clientX, point.clientY))}`;
        // Read defaultPrevented after all event handlers (including capture guards) finish.
        setTimeout(() => {
            taps.push(line + " prevented=" + event.defaultPrevented);
            if (taps.length > 12) taps.shift();
            draw();
        });
    };
    for (const type of ["pointerdown", "touchend", "click"]) {
        window.addEventListener(type, capture, { capture: true, passive: true });
    }
    // Never include arbitrary error/rejection messages or event payloads: they may contain chat text.
    for (const type of ["error", "unhandledrejection"]) {
        window.addEventListener(type, (event) => {
            errors.push(
                `${time()} ${event.type}${event instanceof ErrorEvent ? " line=" + event.lineno + ":" + event.colno : ""}`,
            );
            if (errors.length > 4) errors.shift();
            draw();
        });
    }
    draw();
}
