"use client";

import Link from "next/link";
import { Camera, FileText, MapPin, Search } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/portal/PageHeader";
import { PhotoImage } from "@/components/photos/PhotoImage";
import { ErrorAlert } from "@/components/ui/error-alert";
import { useProjectPhotos } from "@/hooks/usePhotos";
import { useProjects } from "@/hooks/useProjects";
import { useUser } from "@/hooks/useUser";
import type { Project } from "@/interfaces";
import { photoFileUrl } from "@/lib/api/photos";
import { getErrorMessage } from "@/lib/errorMessage";
import { formatDate } from "@/lib/format";
import { applicationRoutes } from "@/utils/applicationRoutes";

// Newest photos shown on each project's card.
const LATEST_PHOTOS = 4;

/** Home page for builders and clients: their projects, with quick links and
 * the latest site photos. */
export default function ClientOverviewPage() {
  const user = useUser().data;
  const projects = useProjects();
  const firstName = user?.name?.trim().split(/\s+/)[0];

  return (
    <>
      <PageHeader
        title={firstName ? `Welcome back, ${firstName}` : "Welcome back"}
        description="Your projects with ExtendOut."
      />
      <ErrorAlert
        message={getErrorMessage(projects, "Failed to load your projects")}
      />
      {projects.data?.length === 0 && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            You haven&apos;t been added to any projects yet. ExtendOut will add
            you when your project starts.
          </CardContent>
        </Card>
      )}
      <div className="flex flex-col gap-6">
        {projects.data?.map((p) => (
          <ProjectSummary key={p.id} project={p} />
        ))}
      </div>
    </>
  );
}

function ProjectSummary({ project }: { project: Project }) {
  const photos = useProjectPhotos(project.id);
  const latest = photos.data?.slice(0, LATEST_PHOTOS);
  const links = [
    { tab: "documents", label: "Documents", icon: FileText },
    { tab: "photos", label: "Photos", icon: Camera },
    { tab: "search", label: "Ask a question", icon: Search },
  ] as const;

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <CardTitle className="wrap-anywhere">
            <Link
              href={applicationRoutes.project(project.id)}
              className="hover:text-primary"
            >
              {project.name}
            </Link>
          </CardTitle>
          {project.address && (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <MapPin size={12} aria-hidden /> {project.address}
            </span>
          )}
        </div>
        <nav
          aria-label={`${project.name} links`}
          className="flex flex-wrap gap-2"
        >
          {links.map(({ tab, label, icon: Icon }) => (
            <Link
              key={tab}
              href={applicationRoutes.project(project.id, tab)}
              className="flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-muted"
            >
              <Icon size={14} aria-hidden /> {label}
            </Link>
          ))}
        </nav>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Latest photos</h3>
          {latest && latest.length > 0 && (
            <Link
              href={applicationRoutes.clientProgress}
              className="text-xs text-primary hover:underline"
            >
              See all
            </Link>
          )}
        </div>
        <ErrorAlert
          message={getErrorMessage(photos, "Failed to load photos")}
        />
        {latest?.length === 0 && (
          <p className="text-sm text-muted-foreground">No site photos yet.</p>
        )}
        {latest && latest.length > 0 && (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {latest.map((photo) => (
              <li key={photo.id} className="flex min-w-0 flex-col gap-1">
                <PhotoImage
                  key={photo.id}
                  src={photoFileUrl(project.id, photo.id)}
                  alt={photo.description ?? "Site photo"}
                  loading="lazy"
                  className="aspect-[4/3] w-full rounded-lg bg-muted object-cover"
                />
                <span className="text-xs text-muted-foreground">
                  {formatDate(photo.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
