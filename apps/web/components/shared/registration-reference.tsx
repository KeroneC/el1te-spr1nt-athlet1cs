"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import styles from "./registration-reference.module.css";

export function RegistrationReference({ value }: { value: string }) {
  const text = useRef<HTMLElement>(null);
  const timeout = useRef<number | undefined>(undefined);
  const [feedback, setFeedback] = useState<"copied" | "manual" | null>(null);
  useEffect(() => () => window.clearTimeout(timeout.current), []);

  async function copy() {
    window.clearTimeout(timeout.current);
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("copied");
      timeout.current = window.setTimeout(() => setFeedback(null), 2200);
    } catch {
      const selection = window.getSelection();
      if (text.current && selection) {
        const range = document.createRange();
        range.selectNodeContents(text.current);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setFeedback("manual");
    }
  }

  return <span className={styles.reference}>
    <code ref={text} className={styles.value}>{value}</code>
    <button type="button" className={styles.copy} aria-label="Copy reference" title="Copy reference"
      data-copied={feedback === "copied" || undefined} onClick={() => void copy()}>
      {feedback === "copied" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
    <span role="status" className={styles.feedback}>
      {feedback === "copied" ? "Reference copied." : feedback === "manual" ? "Copy the reference above manually." : ""}
    </span>
  </span>;
}
