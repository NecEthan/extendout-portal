import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AddUserForm } from "@/app/(protected)/team/add/AddUserForm";
import type { Project } from "@/interfaces";
import { lastRequest, respond } from "@/test-utils/mockApi";

const projects: Project[] = [
  { id: 3, name: "Loft", client: "", address: "" },
  { id: 8, name: "Extension", client: "", address: "" },
];

function renderForm(onDone = jest.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <AddUserForm projects={projects} onDone={onDone} />
    </QueryClientProvider>
  );
  return onDone;
}

function fillEmail(email: string) {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: email },
  });
}

function addProject(id: number) {
  fireEvent.change(screen.getByLabelText("Projects"), {
    target: { value: String(id) },
  });
}

describe("AddUserForm", () => {
  it("creates the user with the chosen projects", async () => {
    const onDone = renderForm();
    fillEmail("sam@test.com");
    addProject(8);
    addProject(3);
    // Chosen projects show as badges and leave the dropdown.
    expect(screen.getByRole("button", { name: "Remove Loft" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Loft" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove Loft" }));

    respond(201, {});
    fireEvent.click(screen.getByRole("button", { name: "Create user" }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(JSON.parse(lastRequest().data)).toEqual({
      name: "",
      email: "sam@test.com",
      role: "client",
      project_ids: [8],
    });
  });

  it("doesn't offer projects for admins", async () => {
    const onDone = renderForm();
    fillEmail("boss@test.com");
    addProject(3);
    fireEvent.change(screen.getByLabelText("Role"), {
      target: { value: "admin" },
    });
    expect(screen.getByText("Admins can see every project.")).toBeVisible();

    respond(201, {});
    fireEvent.click(screen.getByRole("button", { name: "Create user" }));

    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(JSON.parse(lastRequest().data).project_ids).toEqual([]);
  });
});
