import { render, screen } from "@testing-library/react";
import { JobPage } from "@/components/jobs/JobPage";
import { notifyWarning } from "@/lib/notify";

const mockReplace = jest.fn();
const mockResolve = jest.fn();
const mockLifecycle = jest.fn();

jest.mock("next/navigation", () => ({
  usePathname: () => "/jobs",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: mockReplace }),
}));
jest.mock("@/lib/notify", () => require("@test/notify").notifyMock);
jest.mock("@/hooks/use-resolved-venue", () => ({
  useResolvedVenueContext: (id?: string) => mockResolve(id),
}));
jest.mock("@/hooks/use-execution-lifecycle", () => ({
  useExecutionLifecycle: (args: unknown) => mockLifecycle(args),
}));
jest.mock("@/components/admin-panel/TopBar", () => ({
  TopBar: ({ assetOrJobName }: { assetOrJobName?: string }) => <header>{assetOrJobName}</header>,
}));
jest.mock("@/components/ExecutionViewer", () => ({
  ExecutionViewer: ({ jobId }: { jobId: string }) => <div data-testid="execution">{jobId}</div>,
}));

const venue = { venueId: "venue-1", metadata: { name: "First" } };

beforeEach(() => {
  jest.clearAllMocks();
  mockResolve.mockReturnValue({ descriptor: venue, venue, status: "ready" });
  mockLifecycle.mockReturnValue({ job: { name: "Echo" }, notFound: false });
});

it("uses the route client for both the breadcrumb and the job", () => {
  render(<JobPage jobId="job-1" venueId="alias" />);
  expect(mockResolve).toHaveBeenCalledWith("alias");
  expect(mockLifecycle.mock.calls[0][0].venue).toBe(venue);
  expect(screen.getByRole("banner")).toHaveTextContent("Echo");
  expect(screen.getByTestId("execution")).toHaveTextContent("job-1");
});

it("withholds a cached client when the venue is blocked", () => {
  mockResolve.mockReturnValue({ descriptor: venue, venue, status: "unreachable" });
  render(<JobPage jobId="job-1" />);
  expect(mockLifecycle).toHaveBeenCalledWith({ jobId: "job-1", venue: undefined });
  expect(screen.queryByTestId("execution")).not.toBeInTheDocument();
  expect(mockReplace).not.toHaveBeenCalled();
});

it("reports a missing public job once and keeps a scoped miss on the page", () => {
  mockLifecycle.mockReturnValue({ notFound: true });
  const { rerender } = render(<JobPage jobId="gone" venueId="venue-1" />);
  expect(mockReplace).not.toHaveBeenCalled();
  expect(screen.getByTestId("execution")).toBeInTheDocument();

  rerender(<JobPage jobId="gone" />);
  rerender(<JobPage jobId="gone" />);
  expect(mockReplace).toHaveBeenCalledTimes(1);
  expect(mockReplace).toHaveBeenCalledWith("/jobs");
  expect(notifyWarning).toHaveBeenCalledTimes(1);
});
