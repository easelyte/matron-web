import React from "react";
import { createRoot } from "react-dom/client";
import { UpdatePrompt } from "../../../src/journal/update-check";
import { makeDraftStore } from "../../../src/journal/composer-drafts";
import { registerAppWorker, setReloadDraftGuard } from "../../../src/journal/app-worker";

Object.defineProperty(navigator, "standalone", { value: true });
const drafts = makeDraftStore({ serverUrl: location.origin, token: "test", deviceId: 1, userId: 1, username: "test" });
setReloadDraftGuard(() => drafts.prepareReload());
createRoot(document.getElementById("root")!).render(
    <>
        <textarea
            className="mj_ComposerInput_input"
            aria-label="Composer"
            defaultValue={drafts.read("chat").text}
            onChange={(event) => drafts.setDraft("chat", event.target.value)}
        />
        <UpdatePrompt />
    </>,
);
registerAppWorker({
    serviceWorker: navigator.serviceWorker,
    publicPath: "/",
    production: true,
    standalone: true,
    pageUrl: location.href,
});
