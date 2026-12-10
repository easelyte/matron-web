import React from "react";
import { createRoot } from "react-dom/client";
import { UpdatePrompt } from "../../../src/journal/update-check";
import { registerAppWorker } from "../../../src/journal/app-worker";

Object.defineProperty(navigator, "standalone", { value: true });
createRoot(document.getElementById("root")!).render(<UpdatePrompt />);
registerAppWorker({
    serviceWorker: navigator.serviceWorker,
    publicPath: "/",
    production: true,
    standalone: true,
    pageUrl: location.href,
});
