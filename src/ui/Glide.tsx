import { useLayoutEffect, useRef } from "react";

/**
 * Marks what is chosen in the element it stands in, with the viewfinder corners of the Swoop mark. There is one
 * marker for the whole group: when another item is chosen it flies there. With `solid` it is a filled plate instead.
 */
export function Glide({ solid }: { solid?: boolean }) {
    const mark = useRef<HTMLElement>(null);
    const before = useRef<Element | null>(null);
    // After every render of the group: the choice, or the place of the chosen item, may be new.
    useLayoutEffect(() => {
        const el = mark.current!;
        const group = el.parentElement!;
        const place = () => {
            const target = [...group.querySelectorAll<HTMLElement>("[aria-pressed=true], [aria-selected=true]")].find((x) => x.closest("[data-glide]") === group);
            if (!target) {
                before.current = null;
                el.dataset.off = "";
                return;
            }
            // Not getBoundingClientRect: a panel that is still growing open would give a wrong size.
            let x = 0;
            let y = 0;
            for (let at: HTMLElement | null = target; at && at !== group; at = at.offsetParent as HTMLElement | null) {
                x += at.offsetLeft;
                y += at.offsetTop;
            }
            // It flies to another item, but sticks to one that is dragged or resized.
            el.toggleAttribute("data-still", before.current === null || before.current === target);
            before.current = target;
            delete el.dataset.off;
            el.style.left = `${x}px`;
            el.style.top = `${y}px`;
            el.style.width = `${target.offsetWidth}px`;
            el.style.height = `${target.offsetHeight}px`;
        };
        place();
        const size = new ResizeObserver(place);
        size.observe(group);
        return () => size.disconnect();
    });
    return <i ref={mark} className={solid ? "glide solid" : "glide"} aria-hidden="true">{!solid && <><b /><b /><b /><b /></>}</i>;
}
