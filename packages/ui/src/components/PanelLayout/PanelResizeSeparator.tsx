import { useEffect, useRef, type MouseEvent, type Ref } from "react";
import type { PanelDimension } from "./workbenchDimensions";

interface PanelResizeSeparatorProps {
  elementRef?: Ref<HTMLDivElement>;
  growsToward: "left" | "right" | "up";
  label: string;
  controls?: string;
  dimension: PanelDimension;
  onResize: (size: number) => void;
  onCommit?: () => void;
}

const increaseKeys = { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp" };
const decreaseKeys = { left: "ArrowRight", right: "ArrowLeft", up: "ArrowDown" };

export function PanelResizeSeparator({ elementRef, growsToward, label, controls, dimension, onResize, onCommit }: PanelResizeSeparatorProps) {
  const horizontal = growsToward !== "up";
  const direction = growsToward === "right" ? 1 : -1;
  const orientation = horizontal ? "vertical" : "horizontal";
  const stopDrag = useRef<() => void>();
  const { preferred, size, min, max } = dimension;
  const clamp = (value: number) => Math.max(min, Math.min(value, max ?? value));

  useEffect(() => () => stopDrag.current?.(), []);

  function startDrag(event: MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    stopDrag.current?.();
    const start = horizontal ? event.clientX : event.clientY;
    const style = document.body.style;
    const { cursor, userSelect } = style;
    let lastSize = size;
    const move = (next: globalThis.MouseEvent) => {
      const pointer = horizontal ? next.clientX : next.clientY;
      const requested = clamp(size + direction * (pointer - start));
      if (requested === lastSize) return;
      lastSize = requested;
      onResize(requested === size ? preferred : requested);
    };
    const finish = () => {
      stopDrag.current?.();
      if (lastSize !== size) onCommit?.();
    };
    stopDrag.current = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", finish);
      window.removeEventListener("blur", finish);
      style.cursor = cursor;
      style.userSelect = userSelect;
      stopDrag.current = undefined;
    };
    style.cursor = horizontal ? "col-resize" : "row-resize";
    style.userSelect = "none";
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", finish);
    window.addEventListener("blur", finish);
  }

  return (
    <div
      ref={elementRef}
      className={`resize-handle gradient-accent shrink-0 ${horizontal
        ? "resize-handle--vertical cursor-col-resize"
        : "resize-handle--horizontal cursor-row-resize"}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-controls={controls}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      onKeyDown={(event) => {
        const increase = increaseKeys[growsToward];
        const decrease = decreaseKeys[growsToward];
        if (event.key !== increase && event.key !== decrease) return;
        event.preventDefault();
        const requested = clamp(size + (event.key === increase ? 10 : -10));
        if (requested === size) return;
        onResize(requested);
        onCommit?.();
      }}
      onMouseDown={startDrag}
    />
  );
}
