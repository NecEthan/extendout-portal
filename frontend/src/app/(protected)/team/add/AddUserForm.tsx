"use client";

import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorAlert } from "@/components/ui/error-alert";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ROLES, roleLabel } from "@/components/team/Person";
import { useCreateUser } from "@/hooks/useTeam";
import { getErrorMessage } from "@/lib/errorMessage";
import { INPUT_LIMITS } from "@/lib/inputLimits";
import type { Project, UserRole } from "@/interfaces";
import { NativeSelect } from "@/components/ui/native-select";
import { rowSelectClass } from "../components/styles";

/** Admin only: create an account and choose the projects it's on, in one go.
 * There's no password: they log in with a code emailed to them. */
export function AddUserForm({
  projects,
  onDone,
}: {
  projects: Project[];
  onDone: () => void;
}) {
  const createUser = useCreateUser();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("client");
  const [projectIds, setProjectIds] = useState<number[]>([]);

  // Admins can access every project, so memberships don't apply to them.
  const isAdmin = role === "admin";
  const chosen = projects.filter((p) => projectIds.includes(p.id));
  const available = projects.filter((p) => !projectIds.includes(p.id));

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    createUser.mutate(
      {
        name,
        email: email.trim(),
        role,
        project_ids: isAdmin ? [] : projectIds,
      },
      { onSuccess: onDone }
    );
  }

  return (
    <Card className="mt-4">
      <CardContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <ErrorAlert
            message={getErrorMessage(createUser, "Couldn't create the user", {
              409: "Someone with that email already has an account.",
            })}
          />
          <div className="grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-name">Name</Label>
              <Input
                id="user-name"
                maxLength={INPUT_LIMITS.personName}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoFocus
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-email">Email</Label>
              <Input
                id="user-email"
                maxLength={INPUT_LIMITS.email}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
              <span className="text-xs text-muted-foreground">
                They sign in with a code sent to this address.
              </span>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-role">Role</Label>
              <NativeSelect
                id="user-role"
                className="h-10 rounded-lg border border-input bg-transparent px-2.5 text-base md:h-8 md:text-sm"
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="user-projects">Projects</Label>
              {isAdmin ? (
                <span className="text-sm text-muted-foreground">
                  Admins can see every project.
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {chosen.map((p) => (
                    <Badge
                      key={p.id}
                      variant="outline"
                      className="max-w-full min-w-0 gap-1 text-foreground"
                    >
                      <span className="truncate">{p.name}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${p.name}`}
                        className="rounded-sm hover:text-destructive"
                        onClick={() =>
                          setProjectIds((ids) =>
                            ids.filter((id) => id !== p.id)
                          )
                        }
                      >
                        <X size={12} />
                      </button>
                    </Badge>
                  ))}
                  {available.length > 0 ? (
                    <NativeSelect
                      id="user-projects"
                      className={`${rowSelectClass} w-48`}
                      value=""
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        if (id) setProjectIds((ids) => [...ids, id]);
                      }}
                    >
                      <option value="">+ Add to project</option>
                      {available.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </NativeSelect>
                  ) : (
                    projects.length === 0 && (
                      <span className="text-sm text-muted-foreground">
                        No projects yet.
                      </span>
                    )
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onDone}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!email.trim() || createUser.isPending}
            >
              {createUser.isPending ? "Creating…" : "Create user"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
