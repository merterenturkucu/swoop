import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/hanken-grotesk";
import "./ui/base.css";

const Editor = lazy(() => import("./editor/Editor"));
const Recorder = lazy(() => import("./recorder/Recorder"));
const AreaPicker = lazy(() => import("./recorder/AreaPicker"));

// Each window loads the same page and says what it is after the "#".
const [view, query] = window.location.hash.slice(1).split("?");
const params = new URLSearchParams(query);

// The editor follows Windows. The recorder floats over other apps and is always dark.
const light = window.matchMedia("(prefers-color-scheme: light)");
const applyTheme = () => { document.documentElement.dataset.theme = view === "editor" && light.matches ? "light" : "dark"; };
light.addEventListener("change", () => {
    // The new theme opens like an iris from the button that was pressed.
    const page = document as Document & { startViewTransition?: (change: () => void) => void };
    if (view === "editor" && page.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) page.startViewTransition(applyTheme);
    else applyTheme();
});
applyTheme();

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <Suspense>
            {view === "editor" ? <Editor videoPath={params.get("path")!} />
                : view === "picker" ? <AreaPicker displayId={Number(params.get("display"))} />
                : <Recorder />}
        </Suspense>
    </StrictMode>
);
