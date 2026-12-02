"use client";

import { useState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/portal/PageHeader";
import { PhotoImage } from "@/components/photos/PhotoImage";
import { PhotoLightbox } from "@/components/photos/PhotoLightbox";
import { ErrorAlert } from "@/components/ui/error-alert";
import { useProjectPhotos } from "@/hooks/usePhotos";
import { useProjects } from "@/hooks/useProjects";
import type { Project, ProjectPhoto } from "@/interfaces";
import { photoFileUrl } from "@/lib/api/photos";
import { getErrorMessage } from "@/lib/errorMessage";
import { formatDate } from "@/lib/format";
import { applicationRoutes } from "@/utils/applicationRoutes";

/** Site photos from every project the user belongs to, newest first, as a
 * timeline with one entry per day. */
export default function ProgressPhotosPage() {
  const projects = useProjects();

  return (
    <>
      <PageHeader title="Progress Photos" />
      <ErrorAlert
        message={getErrorMessage(projects, "Failed to load your projects")}
      />
      {projects.data?.length === 0 && (
        <EmptyCard>You haven&apos;t been added to any projects yet.</EmptyCard>
      )}
      <div className="flex flex-col gap-10">
        {projects.data?.map((p) => (
          <ProjectTimeline
            key={p.id}
            project={p}
            showName={projects.data.length > 1}
          />
        ))}
      </div>
    </>
  );
}

function ProjectTimeline({
  project,
  showName,
}: {
  project: Project;
  showName: boolean;
}) {
  const photos = useProjectPhotos(project.id);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const days = groupByDay(photos.data ?? []);

  return (
    <section aria-label={project.name} className="flex min-w-0 flex-col gap-4">
      {showName && (
        <h2 className="text-lg font-semibold wrap-anywhere">
          <Link
            href={applicationRoutes.project(project.id, "photos")}
            className="hover:text-primary"
          >
            {project.name}
          </Link>
        </h2>
      )}
      <ErrorAlert message={getErrorMessage(photos, "Failed to load photos")} />
      {photos.data?.length === 0 && <EmptyCard>No site photos yet.</EmptyCard>}

      {days.length > 0 && (
        <ol className="flex flex-col gap-8 border-l-2 border-primary/30 pl-6">
          {days.map((day) => (
            <li key={day.date} className="relative flex flex-col gap-3">
              <span className="absolute top-1 -left-[33px] size-4 rounded-full border-4 border-background bg-primary" />
              <h3 className="text-xs font-medium tracking-wide text-primary uppercase">
                {day.date}
              </h3>
              <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3">
                {day.photos.map(({ photo, index }) => (
                  <figure
                    key={photo.id}
                    className="flex min-w-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
                  >
                    <button
                      type="button"
                      aria-label={`Preview ${photo.description ?? "photo"}`}
                      className="cursor-zoom-in"
                      onClick={() => setPreviewIndex(index)}
                    >
                      <PhotoImage
                        key={photo.id}
                        src={photoFileUrl(project.id, photo.id)}
                        alt={photo.description ?? "Site photo"}
                        loading="lazy"
                        className="aspect-[4/3] w-full bg-muted object-cover"
                      />
                    </button>
                    <figcaption className="flex flex-col gap-0.5 p-3 wrap-anywhere">
                      {photo.description && (
                        <span className="line-clamp-3 text-sm font-medium">
                          {photo.description}
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {photo.uploaded_by_name ?? "Former user"}
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </li>
          ))}
        </ol>
      )}

      {previewIndex !== null && photos.data && (
        <PhotoLightbox
          photos={photos.data}
          index={previewIndex}
          onIndexChange={setPreviewIndex}
          onClose={() => setPreviewIndex(null)}
        />
      )}
    </section>
  );
}

function EmptyCard({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">
        {children}
      </CardContent>
    </Card>
  );
}

/** Photos (already newest first) grouped by the day they were added, keeping
 * each photo's index in the full list for the lightbox. */
function groupByDay(photos: ProjectPhoto[]) {
  const days: {
    date: string;
    photos: { photo: ProjectPhoto; index: number }[];
  }[] = [];
  photos.forEach((photo, index) => {
    const date = formatDate(photo.created_at);
    const last = days[days.length - 1];
    if (last?.date === date) last.photos.push({ photo, index });
    else days.push({ date, photos: [{ photo, index }] });
  });
  return days;
}
