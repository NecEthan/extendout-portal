import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import ClientOverviewPage from "@/app/(protected)/client/page";
import ProgressPhotosPage from "@/app/(protected)/client/progress/page";
import type { Project, ProjectPhoto, User } from "@/interfaces";
import { respondByUrl } from "@/test-utils/mockApi";

const user: User = {
  id: "u1",
  email: "sam@example.com",
  name: "Sam Taylor",
  role: "client",
  created_at: "2026-01-01T00:00:00Z",
};

function project(id: number, name: string): Project {
  return { id, name, client: "Sam", address: `${id} High Street` };
}

function photo(
  id: string,
  projectId: number,
  createdAt: string,
  description: string | null = null
): ProjectPhoto {
  return {
    id,
    project_id: projectId,
    description,
    content_type: "image/jpeg",
    uploaded_by_name: "Tom",
    created_at: createdAt,
    can_delete: false,
  };
}

function renderPage(Page: React.ComponentType) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>
  );
}

describe("Client overview", () => {
  it("greets the user and shows each of their projects with links", async () => {
    respondByUrl({
      "/auth/user": user,
      "/projects": [project(3, "Loft"), project(8, "Extension")],
      "/projects/3/photos": [],
      "/projects/8/photos": [],
    });
    renderPage(ClientOverviewPage);

    expect(
      await screen.findByRole("heading", { name: "Welcome back, Sam" })
    ).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Loft" })).toHaveAttribute(
      "href",
      "/projects/3"
    );
    expect(screen.getByText("8 High Street")).toBeInTheDocument();
    const links = screen.getByRole("navigation", { name: "Extension links" });
    expect(
      within(links).getByRole("link", { name: "Documents" })
    ).toHaveAttribute("href", "/projects/8?tab=documents");
    expect(
      within(links).getByRole("link", { name: "Ask a question" })
    ).toHaveAttribute("href", "/projects/8?tab=search");
  });

  it("shows the newest four photos of a project", async () => {
    respondByUrl({
      "/auth/user": user,
      "/projects": [project(3, "Loft")],
      "/projects/3/photos": ["a", "b", "c", "d", "e"].map((id) =>
        photo(id, 3, "2026-11-10T09:00:00Z", `Photo ${id}`)
      ),
    });
    renderPage(ClientOverviewPage);

    expect(await screen.findByAltText("Photo a")).toHaveAttribute(
      "src",
      expect.stringContaining("/projects/3/photos/a/file")
    );
    expect(screen.getByAltText("Photo d")).toBeInTheDocument();
    expect(screen.queryByAltText("Photo e")).not.toBeInTheDocument();
  });

  it("says so when the user has no projects", async () => {
    respondByUrl({ "/auth/user": { ...user, name: null }, "/projects": [] });
    renderPage(ClientOverviewPage);

    expect(
      await screen.findByText(/haven't been added to any projects/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Welcome back" })
    ).toBeInTheDocument();
  });
});

describe("Progress photos", () => {
  it("groups photos by day, newest first, and opens the lightbox", async () => {
    respondByUrl({
      "/projects": [project(3, "Loft")],
      "/projects/3/photos": [
        photo("p1", 3, "2026-11-10T15:00:00Z", "Roof tiles"),
        photo("p2", 3, "2026-11-10T09:00:00Z", "Battens"),
        photo("p3", 3, "2026-10-02T09:00:00Z", "Steel beam"),
      ],
    });
    renderPage(ProgressPhotosPage);

    const days = await screen.findAllByRole("listitem");
    expect(days).toHaveLength(2);
    expect(within(days[0]).getByText("10 Nov 2026")).toBeInTheDocument();
    expect(within(days[0]).getAllByRole("figure")).toHaveLength(2);
    expect(within(days[1]).getByText("Steel beam")).toBeInTheDocument();
    // One project: no project heading needed.
    expect(screen.queryByRole("heading", { name: "Loft" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Preview Steel beam" }));
    expect(
      screen.getByRole("dialog", { name: "Steel beam" })
    ).toBeInTheDocument();
  });

  it("names each project when there are several", async () => {
    respondByUrl({
      "/projects": [project(3, "Loft"), project(8, "Extension")],
      "/projects/3/photos": [],
      "/projects/8/photos": [photo("p1", 8, "2026-11-10T09:00:00Z")],
    });
    renderPage(ProgressPhotosPage);

    expect(
      await screen.findByRole("heading", { name: "Extension" })
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Loft" })).toBeInTheDocument();
    expect(await screen.findByText("No site photos yet.")).toBeInTheDocument();
  });
});
