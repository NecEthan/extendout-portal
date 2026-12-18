"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { getDevLoginCode } from "@/lib/api/auth";

/** True only where NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE=true is set: local Docker
 * (docker-compose.yml). Never set it in production. Even if it were, the
 * backend only serves codes with EMAIL_BACKEND=outbox, which it refuses to
 * run with outside development, so nothing would show. */
export function showDevLoginCode(): boolean {
  return process.env.NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE === "true";
}

/** Local development only: shows the login code the backend "sent", so you
 * don't have to dig it out of the logs. `requestCount` changes on every
 * (re)send, so the newest code is fetched. */
export function DevLoginCode({
  email,
  requestCount,
  onUse,
}: {
  email: string;
  requestCount: number;
  onUse: (code: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const enabled = showDevLoginCode();
  const { data: code } = useQuery({
    queryKey: ["dev-login-code", email, requestCount],
    queryFn: () => getDevLoginCode(email),
    enabled,
    staleTime: Infinity,
  });
  if (!enabled || !code) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(code!);
      setCopied(true);
    } catch {
      // Clipboard blocked; the code is still selectable text.
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-primary/50 bg-primary/5 px-3 py-2 text-sm">
      <span>
        <span className="text-muted-foreground">Local dev code: </span>
        <span className="font-mono font-semibold tracking-widest select-all">
          {code}
        </span>
      </span>
      <span className="flex gap-1">
        <Button type="button" variant="ghost" size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onUse(code)}
        >
          Fill in
        </Button>
      </span>
    </div>
  );
}
