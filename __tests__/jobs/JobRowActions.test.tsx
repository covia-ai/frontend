import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

jest.mock("@/lib/notify", () => require("@test/notify").notifyMock);

const getMock = jest.fn();
const cancelMock = jest.fn().mockResolvedValue({});
const invokeMock = jest.fn().mockResolvedValue({ id: "0xNEWJOB" });

import { JobRowActions } from "@/components/jobs/JobRowActions";
import { notifySuccess } from "@/lib/notify";
import { RunStatus, type Venue } from "@covia/covia-sdk";
import { useWatchedJobs } from "@/hooks/use-watched-jobs";

// The venue arrives as a prop (the one the list is showing) — never from the
// globally selected venue, which can differ on a /venues/<id>/jobs route.
const venue = {
  venueId: "did:web:venue.example",
  baseUrl: "https://venue.example",
  jobs: { get: getMock, cancel: cancelMock },
  operations: { invoke: invokeMock },
} as unknown as Venue;

// Real job records carry the operation as a content hash under `op` (#322).
const fullJob = (over: Record<string, unknown> = {}) => ({
  metadata: { id: "0xabc", op: "0xop", input: { x: 1 }, status: "COMPLETE", ...over },
});

describe("JobRowActions", () => {
  beforeEach(() => {
    getMock.mockReset().mockResolvedValue(fullJob());
    cancelMock.mockClear();
    invokeMock.mockClear();
    (notifySuccess as jest.Mock).mockClear();
    global.URL.createObjectURL = jest.fn(() => "blob:x");
    global.URL.revokeObjectURL = jest.fn();
  });

  it("re-runs the operation with the fetched op + input", async () => {
    render(<JobRowActions venue={venue} job={{ id: "0xabc", status: RunStatus.COMPLETE }} />);
    await userEvent.click(screen.getByTestId("job-actions-0xabc"));
    await userEvent.click(await screen.findByText("Re-run"));

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith("0xop", { x: 1 }));
    expect(getMock).toHaveBeenCalledWith("0xabc");
    // The receipt deep-links to the new job on the same venue.
    expect(notifySuccess).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        receiptHref: "/venues/did%3Aweb%3Avenue.example/jobs/0xNEWJOB",
      }),
    );
    // Watched like every other user-started run, for the ambient completion
    // notification (#241).
    expect(useWatchedJobs.getState().jobs).toContainEqual(
      expect.objectContaining({ venueId: "did:web:venue.example", jobId: "0xNEWJOB" }),
    );
  });

  it("downloads a JSON receipt built from the job record", async () => {
    render(<JobRowActions venue={venue} job={{ id: "0xabc", status: RunStatus.COMPLETE }} />);
    await userEvent.click(screen.getByTestId("job-actions-0xabc"));
    await userEvent.click(await screen.findByText("Download receipt"));

    await waitFor(() => expect(global.URL.createObjectURL).toHaveBeenCalled());
    expect(getMock).toHaveBeenCalledWith("0xabc");
    expect(notifySuccess).toHaveBeenCalledWith("Receipt downloaded");
  });

  it("shows Cancel only for an active job, and cancels after confirming", async () => {
    const onChanged = jest.fn();
    render(<JobRowActions venue={venue} job={{ id: "0xrun", status: RunStatus.STARTED }} onChanged={onChanged} />);
    await userEvent.click(screen.getByTestId("job-actions-0xrun"));
    await userEvent.click(await screen.findByText("Cancel job"));

    // Confirm dialog → confirm.
    const confirm = await screen.findByRole("button", { name: /cancel job/i });
    await userEvent.click(confirm);

    await waitFor(() => expect(cancelMock).toHaveBeenCalledWith("0xrun"));
    expect(onChanged).toHaveBeenCalled();
  });

  // #580: the menu used to stay open behind the confirmation, and after it.
  it("closes the menu when Cancel opens its confirmation", async () => {
    render(<JobRowActions venue={venue} job={{ id: "0xrun", status: RunStatus.STARTED }} />);
    await userEvent.click(screen.getByTestId("job-actions-0xrun"));
    await userEvent.click(await screen.findByText("Cancel job"));

    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: /cancel job/i }));
    await waitFor(() => expect(cancelMock).toHaveBeenCalledWith("0xrun"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("hides Cancel for a terminal job", async () => {
    render(<JobRowActions venue={venue} job={{ id: "0xdone", status: RunStatus.COMPLETE }} />);
    await userEvent.click(screen.getByTestId("job-actions-0xdone"));
    await screen.findByText("Re-run");
    expect(screen.queryByText("Cancel job")).not.toBeInTheDocument();
  });
});
