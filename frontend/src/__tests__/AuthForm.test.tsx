import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthForm } from "@/components/auth/AuthForm";
import { lastRequest, respond, respondByUrl } from "@/test-utils/mockApi";

const push = jest.fn();
jest.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: jest.fn() }),
}));
jest.mock("next/image", () => ({
  __esModule: true,
  default: ({ alt }: { alt: string }) => <span>{alt}</span>,
}));

function renderForm() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <AuthForm />
    </QueryClientProvider>
  );
}

async function sendCodeTo(email: string) {
  fireEvent.change(screen.getByLabelText("Email"), {
    target: { value: email },
  });
  respond(202, { detail: "sent" });
  fireEvent.click(screen.getByRole("button", { name: "Send code" }));
  await screen.findByText("Check your email");
}

describe("AuthForm", () => {
  beforeEach(() => {
    push.mockReset();
    window.history.pushState({}, "", "/login");
    respond(401, { detail: "Not authenticated" }); // not logged in yet
  });

  it("asks for an email, then the emailed code, then signs in", async () => {
    renderForm();
    expect(screen.queryByLabelText(/password/i)).toBeNull();

    await sendCodeTo(" sam@example.com ");
    expect(JSON.parse(lastRequest().data)).toEqual({
      email: "sam@example.com",
    });
    expect(screen.getByText("sam@example.com")).toBeInTheDocument();

    const signIn = screen.getByRole("button", { name: "Sign in" });
    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "48 29-1" },
    });
    expect(signIn).toBeDisabled(); // only digits kept: "48291"
    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "482913" },
    });

    respond(200, { id: "1", email: "sam@example.com", role: "builder" });
    fireEvent.click(signIn);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard"));
    expect(lastRequest().url).toBe("/auth/verify-code");
    expect(JSON.parse(lastRequest().data)).toEqual({
      email: "sam@example.com",
      code: "482913",
    });
  });

  it("shows the backend's message for a wrong code and stays on the form", async () => {
    renderForm();
    await sendCodeTo("sam@example.com");
    fireEvent.change(screen.getByLabelText("Code"), {
      target: { value: "000000" },
    });
    respond(401, { detail: "That code is wrong or has expired." });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByText("That code is wrong or has expired.")
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("can send a new code or go back to change the email", async () => {
    renderForm();
    await sendCodeTo("sam@example.com");

    respond(202, { detail: "sent" });
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "New code sent"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Use a different email" })
    );
    expect(screen.getByRole("button", { name: "Send code" })).toBeEnabled();
    expect(screen.getByLabelText("Email")).toHaveValue("sam@example.com");
  });
});

describe("AuthForm local dev code", () => {
  const original = process.env.NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE;
  afterEach(() => {
    process.env.NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE = original;
  });
  beforeEach(() => {
    respond(401, { detail: "Not authenticated" }); // not logged in yet
  });

  it("shows the outbox code locally and fills it in", async () => {
    process.env.NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE = "true";
    renderForm();
    respondByUrl({ "/dev/outbox/sam%40example.com": { code: "482913" } });
    await sendCodeTo("sam@example.com");

    expect(await screen.findByText("482913")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Fill in" }));
    expect(screen.getByLabelText("Code")).toHaveValue("482913");
  });

  it("shows nothing when the backend has no outbox (real emails)", async () => {
    process.env.NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE = "true";
    renderForm();
    respondByUrl({}); // every other request, including the outbox: 404
    await sendCodeTo("sam@example.com");

    await waitFor(() => expect(lastRequest().url).toContain("/dev/outbox/"));
    expect(screen.queryByText(/Local dev code/)).toBeNull();
  });

  it("never asks for the code without the local flag", async () => {
    delete process.env.NEXT_PUBLIC_SHOW_DEV_LOGIN_CODE;
    renderForm();
    await sendCodeTo("sam@example.com");

    expect(lastRequest().url).toBe("/auth/request-code");
    expect(screen.queryByText(/Local dev code/)).toBeNull();
  });
});
