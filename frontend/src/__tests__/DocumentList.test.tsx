import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DocumentList } from "@/app/(protected)/projects/[id]/components/DocumentList";
import type { Document } from "@/interfaces";
import { api } from "@/lib/api/axiosClient";
import { lastRequest, respond } from "@/test-utils/mockApi";

function doc(id: string, title: string, hasActive: boolean): Document {
  return {
    id,
    title,
    owner_id: "u1",
    source_type: "upload",
    project_id: 7,
    created_at: "2026-11-10T09:00:00Z",
    latest_version_status: hasActive ? "ACTIVE" : "PROCESSING",
    has_active_version: hasActive,
  };
}

function renderList(documents: Document[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DocumentList documents={documents} />
    </QueryClientProvider>
  );
}

describe("DocumentList download", () => {
  it("links to the download endpoint for documents with a ready version", () => {
    renderList([doc("doc-1", "Loft plan", true)]);

    const link = screen.getByRole("link", { name: "Download Loft plan" });
    expect(link).toHaveAttribute(
      "href",
      `${api.defaults.baseURL}/documents/doc-1/download`
    );
    expect(link).toHaveAttribute("download");
  });

  it("hides download until a version is ready", () => {
    renderList([doc("doc-2", "Still processing", false)]);

    expect(
      screen.queryByRole("link", { name: "Download Still processing" })
    ).toBeNull();
  });
});

describe("DocumentList preview", () => {
  it("opens a preview on the same page for documents with a ready version", () => {
    renderList([doc("doc-3", "Drawings", true)]);

    fireEvent.click(screen.getByRole("button", { name: "Preview Drawings" }));

    return screen
      .findByRole("dialog", { name: "Preview of Drawings" })
      .then((dialog) => expect(dialog).toBeVisible());
  });

  it("has no preview until a version is ready", () => {
    renderList([doc("doc-4", "Still processing", false)]);

    expect(
      screen.queryByRole("button", { name: "Preview Still processing" })
    ).toBeNull();
  });
});

describe("DocumentList delete", () => {
  function openConfirm() {
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Kitchen plans" })
    );
    return screen.findByRole("alertdialog", {
      name: "Delete “Kitchen plans”?",
    });
  }

  it("asks before deleting, and Cancel deletes nothing", async () => {
    renderList([doc("d1", "Kitchen plans", true)]);
    const dialog = await openConfirm();
    expect(dialog).toHaveTextContent("all its versions");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(() => lastRequest()).toThrow("No request was sent");
  });

  it("deletes after confirming, then closes", async () => {
    renderList([doc("d1", "Kitchen plans", true)]);
    await openConfirm();

    respond(204);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(lastRequest().method).toBe("delete");
    expect(lastRequest().url).toContain("d1");
  });

  it("stays open with the error if the delete fails", async () => {
    renderList([doc("d1", "Kitchen plans", true)]);
    await openConfirm();

    respond(500, { detail: "Something broke" });
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Something broke")).toBeInTheDocument();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
