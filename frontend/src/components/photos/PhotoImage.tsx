"use client";

import { useState, type ComponentProps } from "react";
import { ImageOff } from "lucide-react";
import { cn } from "@/lib/utils";

/** A site photo from our API. If it can't be loaded (e.g. its file was
 * removed from storage) it shows "Photo not available" instead of the
 * browser's broken-image icon. Give it a `key` per photo so a new photo
 * gets a fresh try. */
export function PhotoImage({
  alt,
  className,
  fallbackClassName,
  ...props
}: ComponentProps<"img"> & {
  /** Sizes the placeholder; defaults to `className`. */
  fallbackClassName?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span
        role="img"
        aria-label={`${alt || "Photo"} (not available)`}
        className={cn(
          "flex flex-col items-center justify-center gap-2 bg-muted text-sm text-muted-foreground",
          fallbackClassName ?? className
        )}
        onClick={props.onClick}
      >
        <ImageOff aria-hidden className="size-6" />
        Photo not available
      </span>
    );
  }
  return (
    // Served by our API (auth-checked), so not next/image.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={alt}
      className={className}
      {...props}
      onError={() => setFailed(true)}
    />
  );
}
