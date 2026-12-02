import { Leaf } from "lucide-react";
import "./styles/leaf-progress.css";

/** Decorative animation for an indeterminate operation with a separate status label. */
export function LeafProgress() {
  return (
    <span className="leaf-progress" aria-hidden="true">
      <span className="leaf-progress-glide">
        <Leaf size={18} strokeWidth={1.7} />
      </span>
    </span>
  );
}
