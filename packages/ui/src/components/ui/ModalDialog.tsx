import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";

interface ModalDialogProps {
  children: ReactNode;
  labelledBy: string;
  describedBy: string;
  initialFocusSelector: string;
  returnFocusRef?: RefObject<HTMLElement>;
  wide?: boolean;
  onDismiss(): void;
}

export function ModalDialog({
  children,
  labelledBy,
  describedBy,
  initialFocusSelector,
  returnFocusRef,
  wide = false,
  onDismiss,
}: ModalDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const opener = returnFocusRef?.current ?? element.ownerDocument.activeElement;
    element.showModal();
    element.querySelector<HTMLElement>(initialFocusSelector)?.focus({ preventScroll: true });
    return () => {
      const hadFocus = element.contains(element.ownerDocument.activeElement);
      if (element.open) element.close();
      const active = element.ownerDocument.activeElement;
      if (opener instanceof HTMLElement && opener.isConnected &&
          (active === element.ownerDocument.body || element.contains(active) || (returnFocusRef && hadFocus))) {
        opener.focus({ preventScroll: true });
      }
    };
  }, [initialFocusSelector, returnFocusRef]);

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      className={`max-h-[90vh] w-[calc(100%_-_2rem)] ${wide ? "max-w-6xl" : "max-w-4xl"} overflow-auto rounded-lg border border-[var(--border-default)] bg-[var(--surface-overlay)] p-5 text-[var(--text-primary)] shadow-xl backdrop:bg-black/60`}
      onCancel={(event) => {
        event.preventDefault();
        onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
