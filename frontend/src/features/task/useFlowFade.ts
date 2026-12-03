import { useEffect, useState } from "react";
import { observeSize } from "@/components/system/fits";

/** Hidden is which edges of the flow have content scrolled out of sight. */
interface Hidden {
  left: boolean;
  right: boolean;
}

// fadeOf is the class that fades the edges that hide content, or none.
function fadeOf({ left, right }: Hidden): string | undefined {
  if (left && right) return "flow-fade-both";
  return left ? "flow-fade-left" : right ? "flow-fade-right" : undefined;
}

// useHidden tells which edges of the viewport hide content, read on scroll and on resize.
function useHidden(viewport: HTMLElement | null): Hidden {
  const [hidden, setHidden] = useState<Hidden>({ left: false, right: false });
  useEffect(() => {
    if (viewport === null) return;
    const read = () => {
      const left = viewport.scrollLeft > 0;
      const right = viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth;
      setHidden((before) =>
        before.left === left && before.right === right ? before : { left, right },
      );
    };
    read();
    viewport.addEventListener("scroll", read, { passive: true });
    const stop = observeSize(viewport, read);
    const content = viewport.firstElementChild;
    const stopContent = content === null ? undefined : observeSize(content, read);
    return () => {
      viewport.removeEventListener("scroll", read);
      stop();
      stopContent?.();
    };
  }, [viewport]);
  return hidden;
}

/** useFlowFade is the class that fades the edges of the viewport of a flow that hide content, or none. */
export function useFlowFade(viewport: HTMLElement | null): string | undefined {
  return fadeOf(useHidden(viewport));
}
