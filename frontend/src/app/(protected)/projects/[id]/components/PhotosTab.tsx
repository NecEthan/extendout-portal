"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ErrorAlert } from "@/components/ui/error-alert";
import { useDeletePhoto, useProjectPhotos } from "@/hooks/usePhotos";
import type { ProjectPhoto } from "@/interfaces";
import { photoFileUrl } from "@/lib/api/photos";
import { getErrorMessage } from "@/lib/errorMessage";
import { formatDate } from "@/lib/format";
import { PhotoImage } from "@/components/photos/PhotoImage";
import { PhotoLightbox } from "@/components/photos/PhotoLightbox";
import { PhotoUploadForm } from "./PhotoUploadForm";

export function PhotosTab({ projectId }: { projectId: number }) {
  const photos = useProjectPhotos(projectId);
  const deletePhoto = useDeletePhoto(projectId);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  // The photo waiting for "Are you sure?" on Delete.
  const [deleting, setDeleting] = useState<ProjectPhoto | null>(null);
  const error = getErrorMessage(photos, "Failed to load photos");

  function closeDeleteDialog() {
    setDeleting(null);
    deletePhoto.reset();
  }

  return (
    <div className="flex flex-col gap-4">
      <PhotoUploadForm projectId={projectId} />
      <ErrorAlert message={error} />

      {photos.data?.length === 0 && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            No site photos yet.
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
        {photos.data?.map((photo, i) => (
          <figure
            key={photo.id}
            className="flex min-w-0 flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10"
          >
            <button
              type="button"
              aria-label={`Preview ${photo.description ?? "photo"}`}
              className="cursor-zoom-in"
              onClick={() => setPreviewIndex(i)}
            >
              <PhotoImage
                key={photo.id}
                src={photoFileUrl(projectId, photo.id)}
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
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  {photo.uploaded_by_name ?? "Former user"} ·{" "}
                  {formatDate(photo.created_at)}
                </span>
                {photo.can_delete && (
                  <button
                    type="button"
                    aria-label={`Delete ${photo.description ?? "photo"}`}
                    title="Delete photo"
                    className="-m-1 shrink-0 rounded-sm p-2 text-muted-foreground md:m-0 md:p-1 hover:text-destructive disabled:opacity-50"
                    onClick={() => {
                      deletePhoto.reset();
                      setDeleting(photo);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </figcaption>
          </figure>
        ))}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && closeDeleteDialog()}
        title="Delete this photo?"
        description={
          deleting?.description
            ? `“${deleting.description}” will be deleted for everyone on this project. This can't be undone.`
            : "The photo will be deleted for everyone on this project. This can't be undone."
        }
        confirmLabel="Delete"
        pendingLabel="Deleting…"
        pending={deletePhoto.isPending}
        error={getErrorMessage(deletePhoto, "Couldn't delete the photo")}
        onConfirm={() =>
          deleting &&
          deletePhoto.mutate(deleting.id, { onSuccess: closeDeleteDialog })
        }
      />

      {previewIndex !== null && photos.data && (
        <PhotoLightbox
          photos={photos.data}
          index={previewIndex}
          onIndexChange={setPreviewIndex}
          onClose={() => setPreviewIndex(null)}
        />
      )}
    </div>
  );
}
