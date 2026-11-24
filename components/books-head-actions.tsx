"use client";
// Books page: each section's main buttons (New invoice, Add income, Export for filing…) sit in the page header,
// top right, on desktop. On phones (or where there's no Books header) they stay in the section itself.
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const BOOKS_HEAD_ACTIONS_ID = "books-head-actions";

export function BooksHeadActions({ children, className = "" }: { children: ReactNode; className?: string }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const find = () => setSlot(window.matchMedia("(min-width: 761px)").matches ? document.getElementById(BOOKS_HEAD_ACTIONS_ID) : null);
    find();
    const mq = window.matchMedia("(min-width: 761px)");
    mq.addEventListener?.("change", find);
    return () => mq.removeEventListener?.("change", find);
  }, []);
  if (slot) return createPortal(<div className={`books-head-btns ${className}`}>{children}</div>, slot);
  return <div className={className}>{children}</div>;
}
