import { render, screen } from "@testing-library/react";
import { RunStatus, type Venue } from "@covia/covia-sdk";

const mockLifecycle = jest.fn();
jest.mock("@/hooks/use-execution-lifecycle", () => ({
  useExecutionLifecycle: (props: unknown) => mockLifecycle(props),
}));
jest.mock("@/components/ExecutionViewer", () => ({
  ExecutionViewer: ({ jobId }: { jobId: string }) => <div data-testid="exec-viewer">{jobId}</div>,
}));
jest.mock("@/components/jobs/JobRowActions", () => ({
  JobRowActions: ({ job }: { job: { id?: string } }) => <div data-testid="row-actions">{job.id}</div>,
}));

import { JobDetailDrawer } from "@/components/jobs/JobDetailDrawer";

const venue = { venueId: "venue-1" } as Venue;

describe("JobDetailDrawer", () => {
  beforeEach(() => {
    mockLifecycle.mockReset().mockReturnValue({ notFound: false });
  });

  it("is closed (renders nothing) when job is null", () => {
    render(<JobDetailDrawer job={null} venue={venue} onOpenChange={() => {}} />);
    expect(mockLifecycle).not.toHaveBeenCalled();
    expect(screen.queryByTestId("exec-viewer")).not.toBeInTheDocument();
  });

  it("opens with the detail viewer, actions, and an Open-full-page link", () => {
    render(
      <JobDetailDrawer
        job={{ id: "0xabc", status: RunStatus.COMPLETE }}
        venue={venue}
        fullHref="/job/0xabc"
        onOpenChange={() => {}}
      />,
    );
    expect(mockLifecycle.mock.calls[0][0].venue).toBe(venue);
    expect(screen.getByTestId("exec-viewer")).toHaveTextContent("0xabc");
    expect(screen.getByTestId("row-actions")).toHaveTextContent("0xabc");
    const link = screen.getByRole("link", { name: /open full page/i });
    expect(link).toHaveAttribute("href", "/job/0xabc");
  });

  it("closes a missing job without navigating away from the list", () => {
    mockLifecycle.mockReturnValue({ notFound: true });
    const onOpenChange = jest.fn();
    render(
      <JobDetailDrawer
        job={{ id: "gone", status: RunStatus.COMPLETE }}
        venue={venue}
        onOpenChange={onOpenChange}
      />,
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
