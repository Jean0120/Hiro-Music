import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Solo se montan las filas visibles y un pequeño margen para el desplazamiento.
export function Rows({
  count,
  height,
  render,
}: {
  count: number;
  height: number;
  render: (index: number) => ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState([0, 32]);
  const virtual = count > 50;
  useLayoutEffect(() => {
    if (!virtual) return;
    const element = list.current!;
    const viewport = element.parentElement!;
    const update = () => {
      const offset =
        viewport.getBoundingClientRect().top -
        element.getBoundingClientRect().top;
      const start = Math.max(0, Math.floor(offset / height) - 6);
      const end = Math.min(
        count,
        Math.ceil((offset + viewport.clientHeight) / height) + 6,
      );
      setRange((previous) =>
        previous[0] === start && previous[1] === end ? previous : [start, end],
      );
    };
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(viewport);
    resize.observe(element);
    return () => {
      viewport.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [count, height, virtual]);
  if (!virtual) return Array.from({ length: count }, (_, i) => render(i));
  const start = Math.min(count, range[0]);
  const end = Math.min(count, Math.max(start, range[1]));
  return (
    <div
      ref={list}
      className="virtual-rows"
      style={{ height: count * height, paddingTop: start * height }}
    >
      {Array.from({ length: end - start }, (_, i) => render(i + start))}
    </div>
  );
}
