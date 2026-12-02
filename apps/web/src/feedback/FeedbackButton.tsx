import { useState } from "react";
import { Bug } from "lucide-react";
import { captureCurrentScreenshot } from "./feedback-service";
import { FeedbackDialog } from "./FeedbackDialog";

export type FeedbackButtonVariant = "inline" | "floating" | "presenter";

export function FeedbackButton({
  variant = "inline",
}: {
  variant?: FeedbackButtonVariant;
}) {
  const [open, setOpen] = useState(false);
  const [screenshot, setScreenshot] = useState("");
  const [capturing, setCapturing] = useState(false);

  async function handleClick() {
    if (capturing || open) return;
    setCapturing(true);
    try {
      const dataUrl = await captureCurrentScreenshot();
      setScreenshot(dataUrl);
      setOpen(true);
    } finally {
      setCapturing(false);
    }
  }

  const className =
    variant === "floating"
      ? "debug-button debug-button-floating"
      : variant === "presenter"
        ? "presenter-notes-btn presenter-bug-btn"
        : "debug-button";

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label="Report bug or request feature"
        title="Report a bug or request a feature"
        disabled={capturing}
        onClick={handleClick}
      >
        <Bug size={variant === "floating" ? 18 : variant === "presenter" ? 15 : 16} aria-hidden="true" />
        {variant === "presenter" ? <span>Report bug</span> : null}
      </button>
      {open ? (
        <FeedbackDialog
          screenshot={screenshot}
          onClose={() => {
            setOpen(false);
            setScreenshot("");
          }}
        />
      ) : null}
    </>
  );
}
