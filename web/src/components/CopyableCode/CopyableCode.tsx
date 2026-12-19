import { useState } from "react";
import styles from "./CopyableCode.module.css";

/**
 * Code snippet that copies its text to the clipboard on click: inline, or with `block` a preformatted block for
 * several lines, such as a configuration file's content, with a Copy button in its corner that says when it has.
 */
export function CopyableCode({ text, block = false }: { text: string; block?: boolean }) {
  const [copied, setCopied] = useState(false);

  function handleClick() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    });
  }

  const className = `${styles.code} ${block ? styles.block : ""} ${copied ? styles.copied : ""}`;
  if (block) {
    return (
      <div className={styles.blockWrap}>
        <pre className={`${styles.code} ${styles.block}`} onClick={handleClick}>
          {text}
        </pre>
        <button type="button" className={styles.copyButton} onClick={handleClick}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    );
  }
  return (
    <code className={className} onClick={handleClick} role="button" tabIndex={0}>
      {copied ? "Copied!" : text}
    </code>
  );
}
