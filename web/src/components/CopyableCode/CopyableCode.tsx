import { copyLabel, useCopy } from "../../hooks/useCopy";
import styles from "./CopyableCode.module.css";

/**
 * Code snippet that copies its text to the clipboard on click: inline, or with `block` a preformatted block for
 * several lines, such as a configuration file's content, with a Copy button beside the text that says how it went.
 */
export function CopyableCode({ text, block = false }: { text: string; block?: boolean }) {
  const { copied, copy } = useCopy();
  const handleClick = () => copy(text);

  if (block) {
    return (
      <div className={styles.blockWrap}>
        <pre className={styles.block} onClick={handleClick}>
          {text}
        </pre>
        <button type="button" className={styles.copyButton} onClick={handleClick}>
          {copyLabel(copied)}
        </button>
      </div>
    );
  }
  return (
    <code className={`${styles.code} ${copied ? styles.copied : ""}`} onClick={handleClick} role="button" tabIndex={0}>
      {copyLabel(copied, text)}
    </code>
  );
}
