import { Download } from "../icons";
import { useToast } from "../Toast";
import { triggerInstall, installInstructions } from "./installPrompt";

interface InstallButtonProps {
  className?: string;
  /** Called after a click so the host can e.g. close the mobile sidebar. */
  onSelect?: () => void;
}

/** Whether the page runs as the installed app, in its own window: iOS says so through navigator.standalone. */
function runsInstalled(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** An "Install app" action, left out inside the installed app itself. Where the browser captured an install prompt
 *  (Chromium) the click fires the native dialog; otherwise it shows how to install manually. From a browser tab
 *  there is no reliable way to tell whether the app is installed already, so a tab always shows it. */
export function InstallButton({ className, onSelect }: InstallButtonProps) {
  const { toast } = useToast();

  async function handleClick() {
    const opened = await triggerInstall();
    if (!opened) {
      // Manual-install steps differ per platform and need reading, so give the toast longer.
      toast(installInstructions(), "default", 9000);
    }
    onSelect?.();
  }

  if (runsInstalled()) return null;

  return (
    <button type="button" className={className} onClick={() => void handleClick()}>
      <Download size={16} aria-hidden="true" />
      Install app
    </button>
  );
}
