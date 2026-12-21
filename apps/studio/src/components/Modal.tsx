import { useEffect, useRef, type FormEvent, type ReactNode } from "react";

/** A dialog over the page (a sheet from the bottom on phones). Escape or the backdrop closes it. */
export function Modal({ title, onClose, onSubmit, children, footer, wide }: { title: string; onClose(): void; onSubmit(e: FormEvent): void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input, select, textarea, button")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; back?.focus?.(); };
  }, [onClose]);
  return (
    <div className="modal-wrap" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={ref} className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="modalT" noValidate onSubmit={(e) => { e.preventDefault(); onSubmit(e); }}>
        <header><h2 id="modalT">{title}</h2></header>
        <div className="mb">{children}</div>
        <footer>{footer}</footer>
      </form>
    </div>
  );
}
