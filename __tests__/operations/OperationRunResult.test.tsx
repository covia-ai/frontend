import type { Venue } from '@covia/covia-sdk';
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

const mockLifecycle = jest.fn();
jest.mock('@/hooks/use-execution-lifecycle', () => ({
  useExecutionLifecycle: (...args: any[]) => mockLifecycle(...args),
}));
jest.mock('@/components/execution/ExecutionDataTable', () => ({
  ExecutionDataTable: () => <div data-testid="execution-data-table" />,
}));

import { OperationRunResult } from '@/components/execution/OperationRunResult';

const venue = { venueId: 'venue-1' } as Venue;
const base = {
  job: undefined,
  operationAsset: undefined,
  loading: false,
  error: null,
  notFound: false,
  streaming: false,
};

describe('OperationRunResult', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders the status and output once the job resolves', () => {
    mockLifecycle.mockReturnValue({
      ...base,
      job: { status: 'COMPLETE', output: { text: 'hi' } },
    });

    render(<OperationRunResult jobId="job-1" venue={venue} />);

    expect(mockLifecycle).toHaveBeenCalledWith({ jobId: 'job-1', venue });
    expect(screen.getByTestId('operation-run-result')).toBeInTheDocument();
    expect(screen.getByTestId('execution-data-table')).toBeInTheDocument();
  });

  // The hook reports a missing job as `notFound` with `error` nulled. Without
  // an explicit branch this fell through to `!job` and rendered nothing, so the
  // caller's bordered result panel sat empty with no explanation.
  it('shows the Streaming pill in the active (blue) tone while streaming', () => {
    mockLifecycle.mockReturnValue({
      ...base,
      streaming: true,
      job: { status: 'STARTED' },
    });

    render(<OperationRunResult jobId="job-1" venue={venue} />);

    // The live/streaming indicator routes through the `active` tone
    // (TONE_STYLES.active) — blue, not a hand-rolled green/emerald.
    const pill = screen.getByText('Streaming');
    expect(pill.className).toEqual(expect.stringContaining('bg-blue-100'));
    expect(pill.className).not.toEqual(expect.stringContaining('green'));
    expect(pill.className).not.toEqual(expect.stringContaining('emerald'));
  });

  it('explains a job that no longer exists instead of rendering nothing', () => {
    mockLifecycle.mockReturnValue({ ...base, notFound: true });

    render(<OperationRunResult jobId="job-gone" venue={venue} />);

    expect(screen.getByTestId('operation-run-not-found')).toBeInTheDocument();
    expect(screen.queryByTestId('operation-run-result')).not.toBeInTheDocument();
  });

  it('shows the error when the lifecycle fails for another reason', () => {
    mockLifecycle.mockReturnValue({ ...base, error: 'network request failed' });

    render(<OperationRunResult jobId="job-1" venue={venue} />);

    // ErrorDisplay summarises the raw message; "Connection error" is its
    // summary for a network failure.
    expect(screen.getByText('Connection error')).toBeInTheDocument();
    expect(screen.queryByTestId('operation-run-not-found')).not.toBeInTheDocument();
  });
});
