import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

jest.mock('@/components/admin-panel/TopBar', () => ({
  TopBar: () => <div data-testid="top-bar" />,
}));

// 998 jobs on the venue; the index serves windowed slices oldest-first.
const TOTAL = 998;
// Each record's status, by rank; a test may override it and restore it.
const ALL_COMPLETE = (_rank: number) => 'COMPLETE';
let mockStatusOf: (rank: number) => string = ALL_COMPLETE;
const record = (rank: number) => ({
  id: `0x${String(rank).padStart(4, '0')}`,
  name: `job-${rank}`,
  status: mockStatusOf(rank),
  created: 1783671875945 + rank,
  updated: 1783671875999 + rank,
});

let mockVenue: any = {
  venueId: 'venue-1',
  metadata: { name: 'Test Venue' },
  workspace: {
    list: jest.fn().mockResolvedValue({ exists: true, count: TOTAL, keys: [] }),
    slice: jest.fn((_path: string, offset: number, limit: number) =>
      Promise.resolve({
        exists: true,
        count: TOTAL,
        values: Array.from({ length: limit }, (_, i) => ({
          key: String(offset + i).padStart(4, '0'),
          value: record(offset + i),
        })),
      })),
  },
  // The old implementation went through these — they must stay untouched.
  jobs: { list: jest.fn(), get: jest.fn() },
};

let mockAuthenticated = true;
jest.mock('@/hooks/use-resolved-venue', () => ({
  useResolvedVenueContext: () => ({
    descriptor: mockVenue,
    venue: mockVenue,
    status: 'ready',
    auth: { type: 'keypair' },
    isAuthenticated: mockAuthenticated,
  }),
}));
jest.mock('@/hooks/use-venues', () => ({
  useVenues: () => ({ venues: [mockVenue] }),
}));

import { JobList } from '@/components/JobList';
import { warmSparkline } from '@test/lazy-boundaries';

// Compile the lazy module before the clock starts — see @test/lazy-boundaries.
beforeAll(warmSparkline);

describe('JobList windowed fetching', () => {
  beforeEach(() => {
    mockVenue.workspace.list.mockClear();
    mockVenue.workspace.slice.mockClear();
    mockVenue.jobs.list.mockClear();
    mockVenue.jobs.get.mockClear();
  });

  it('loads a page as one newest-window slice — no full id list, no per-job GETs', async () => {
    render(<JobList />);

    // Page 1 of 998 newest-first = ranks 988..997, i.e. slice('j', 988, 10).
    await waitFor(() => {
      expect(mockVenue.workspace.slice).toHaveBeenCalledWith('j', TOTAL - 10, 10);
    });
    // Job names now render in both the desktop table and the mobile card
    // list (CSS hides one; jsdom keeps both in the DOM), so match all.
    expect((await screen.findAllByText('job-997')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('job-988').length).toBeGreaterThan(0);
    expect(screen.getByText(/Showing 10 of 998/)).toBeInTheDocument();

    expect(mockVenue.jobs.list).not.toHaveBeenCalled();
    expect(mockVenue.jobs.get).not.toHaveBeenCalled();
    // The heavy FILTER_WINDOW read is deferred until filters are used —
    // a plain page load fetches exactly one count probe and one page slice.
    expect(mockVenue.workspace.slice).not.toHaveBeenCalledWith('j', TOTAL - 100, 100);
    expect(mockVenue.workspace.list).toHaveBeenCalledTimes(1);
  });

  it("hides previous jobs while a second account on the same venue loads", async () => {
    const { rerender } = render(<JobList />);
    await screen.findAllByText("job-997");
    const previous = mockVenue;
    try {
      mockVenue = { ...previous, workspace: { list: jest.fn(() => new Promise(() => {})) } };
      rerender(<JobList />);
      expect(screen.queryAllByText("job-997")).toHaveLength(0);
      expect(mockVenue.workspace.list).toHaveBeenCalledTimes(1);
    } finally {
      mockVenue = previous;
    }
  });

  it("can grow a filtered result more than once without fetching another window", async () => {
    window.history.replaceState({}, "", "/jobs?status=COMPLETE");
    try {
      const user = userEvent.setup({ delay: null });
      render(<JobList />);
      const older = await screen.findByRole("button", { name: /load older jobs/i });
      await user.click(older);
      await user.click(older);
      expect(screen.getAllByText("job-968").length).toBeGreaterThan(0);
      expect(mockVenue.workspace.slice.mock.calls.filter(([, , size]: [string, number, number]) => size === 100)).toHaveLength(1);
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it('grows the window (infinite scroll) when "Load older jobs" is used', async () => {
    const user = userEvent.setup();
    render(<JobList />);
    await waitFor(() =>
      expect(mockVenue.workspace.slice).toHaveBeenCalledWith('j', TOTAL - 10, 10),
    );
    expect(screen.getByText(/Showing 10 of 998/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /load older jobs/i }));

    // The window grows by one page and re-reads the newest 20 from the end.
    await waitFor(() =>
      expect(mockVenue.workspace.slice).toHaveBeenCalledWith('j', TOTAL - 20, 20),
    );
    expect(screen.getByText(/Showing 20 of 998/)).toBeInTheDocument();
  });

  it('search fetches one filter window instead of per-job GETs', async () => {
    const user = userEvent.setup();
    render(<JobList />);
    await screen.findAllByText('job-997');

    // Search now lives inside the Filters sheet — open it, type, and commit
    // via "Apply Filters" (edits are staged until then).
    await user.click(screen.getByTestId('filters-trigger'));
    await user.type(await screen.findByPlaceholderText(/Search by id/), 'job-9');
    await user.click(screen.getByRole('button', { name: /apply filters/i }));

    // One FILTER_WINDOW-record window: slice('j', 898, 100), after the 300ms debounce.
    await waitFor(() => {
      expect(mockVenue.workspace.slice).toHaveBeenCalledWith('j', TOTAL - 100, 100);
    });
    expect(mockVenue.jobs.get).not.toHaveBeenCalled();
    // The window fetch reuses the count learned by the initial page slice —
    // no second list() probe.
    expect(mockVenue.workspace.list).toHaveBeenCalledTimes(1);
  });

  describe('?status= deep link (#364)', () => {
    afterEach(() => window.history.replaceState({}, '', '/'));

    it('starts filtered to the status the link names', async () => {
      window.history.replaceState({}, '', '/jobs?status=AUTH_REQUIRED');
      render(<JobList />);

      // A filter reads one FILTER_WINDOW window, and every fixture job is COMPLETE.
      await waitFor(() => {
        expect(mockVenue.workspace.slice).toHaveBeenCalledWith('j', TOTAL - 100, 100);
      });
      expect(await screen.findByText(/Showing 0 of/)).toBeInTheDocument();
    });

    it('ignores a status it does not know', async () => {
      window.history.replaceState({}, '', '/jobs?status=BOGUS');
      render(<JobList />);

      expect((await screen.findAllByText('job-997')).length).toBeGreaterThan(0);
      expect(mockVenue.workspace.slice).not.toHaveBeenCalledWith('j', TOTAL - 100, 100);
    });
  });

  it('recovers from a stale count between list() and slice() (#193)', async () => {
    // The list() probe reads count=990, but the index has already grown to
    // TOTAL (998) by the time slice() runs — the stale-count race behind
    // #193. The same correction covers a stale cached count reused on
    // pagination/refresh.
    const guessCount = 990;
    mockVenue.workspace.list.mockResolvedValue({ exists: true, count: guessCount, keys: [] });
    mockVenue.workspace.slice.mockImplementation((_p: string, offset: number, limit: number) =>
      Promise.resolve({
        exists: true,
        count: TOTAL, // slice's own response carries the live count
        values: Array.from({ length: limit }, (_, i) => ({
          key: String(offset + i).padStart(4, '0'),
          value: record(offset + i),
        })),
      }));

    render(<JobList />);

    // Page window is first computed against the stale guess (ranks
    // 980..989), then recomputed against the live count once slice's
    // response disagrees with it (998 !== 990), landing on 988..997.
    await waitFor(() => {
      expect(mockVenue.workspace.slice).toHaveBeenCalledWith('j', guessCount - 10, 10);
    });
    await waitFor(() => {
      expect(mockVenue.workspace.slice).toHaveBeenCalledWith('j', TOTAL - 10, 10);
    });

    // 988..997 (corrected) and 980..989 (stale) overlap at 988-989, so
    // assert on ranks unique to each: 997 only in the corrected window,
    // 980 only in the stale one.
    expect((await screen.findAllByText('job-997')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('job-980')).toHaveLength(0);
    expect(screen.getByText(/Showing 10 of 998/)).toBeInTheDocument();
  });
});

describe('JobList trend sparklines (#225)', () => {
  beforeEach(() => {
    mockVenue.workspace.list.mockClear();
    mockVenue.workspace.slice.mockClear();
  });

  it('shows a trend sparkline on Success Rate and Latency, not Total Jobs', async () => {
    render(<JobList />);
    await screen.findAllByText('job-997');

    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'Success Rate trend' })).toBeInTheDocument();
    });
    expect(screen.getByRole('img', { name: 'Latency (p50) trend' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Total Jobs trend' })).not.toBeInTheDocument();
  });

  // #579: a cancellation is neither a success nor a failure.
  it('leaves cancelled jobs out of the success rate', async () => {
    mockStatusOf = (rank) => (rank % 2 === 0 ? 'CANCELLED' : 'COMPLETE');
    try {
      render(<JobList />);
      await screen.findAllByText('job-997');

      // Half the window is cancelled and the rest completed: 100%, not 50%.
      await waitFor(() => {
        expect(screen.getByText('100%')).toBeInTheDocument();
      });
      expect(screen.queryByText('50%')).not.toBeInTheDocument();
    } finally {
      mockStatusOf = ALL_COMPLETE;
    }
  });

  it('sources the headline stats from the recent venue window, labelled honestly', async () => {
    render(<JobList />);
    await screen.findAllByText('job-997');

    // The stats window is all COMPLETE → 100%, captioned "last N jobs"
    // (venue-wide), not the misleading page-scoped "of 10 jobs on this page".
    await waitFor(() => {
      expect(screen.getByText('100%')).toBeInTheDocument();
    });
    expect(screen.getAllByText(/last \d+ jobs/).length).toBeGreaterThan(0);
    expect(screen.queryByText('of 10 jobs on this page')).not.toBeInTheDocument();
  });

  it('renders both the desktop table row and the mobile card for a job, and the new tiles', async () => {
    render(<JobList />);
    await screen.findAllByText('job-997');

    // Dual layout: each job appears in the (md+) table and the mobile card list.
    expect(screen.getAllByText('job-997').length).toBeGreaterThanOrEqual(2);
    // The redesigned stat band adds Latency and Failures tiles.
    await waitFor(() => {
      expect(screen.getByText('Latency (p50)')).toBeInTheDocument();
    });
    expect(screen.getByText('Failures')).toBeInTheDocument();
  });
});

describe('JobList does not assert zeros before the count is known (#419)', () => {
  beforeEach(() => {
    mockVenue.workspace.list.mockClear();
    mockVenue.workspace.slice.mockClear();
  });

  it('holds the total and the summary until a read lands, then shows them', async () => {
    // Nothing resolves yet: the component is in exactly the state a user sees
    // in the first seconds of a cold load.
    let releaseList: (v: any) => void = () => {};
    let releaseSlice: (v: any) => void = () => {};
    mockVenue.workspace.list.mockReturnValueOnce(
      new Promise((resolve) => { releaseList = resolve; }));
    mockVenue.workspace.slice.mockReturnValueOnce(
      new Promise((resolve) => { releaseSlice = resolve; }));

    render(<JobList />);

    // The bug: "Showing 0 of 0" and a Total Jobs of 0 — a definite claim that
    // this venue has no jobs, made before anything was read.
    await screen.findByText(/Counting jobs/i);
    expect(screen.queryByText(/Showing 0 of 0/)).not.toBeInTheDocument();

    releaseList({ exists: true, count: TOTAL, keys: [] });
    releaseSlice({
      exists: true,
      count: TOTAL,
      values: Array.from({ length: 10 }, (_, i) => ({
        key: String(988 + i).padStart(4, '0'),
        value: record(988 + i),
      })),
    });

    await waitFor(() =>
      expect(screen.getByText(/Showing 10 of 998/)).toBeInTheDocument());
    expect(screen.queryByText(/Counting jobs/i)).not.toBeInTheDocument();
  });

  it('still reports a genuinely empty venue as zero', async () => {
    mockVenue.workspace.list.mockResolvedValueOnce({ exists: true, count: 0, keys: [] });
    mockVenue.workspace.slice.mockResolvedValueOnce({ exists: true, count: 0, values: [] });

    render(<JobList />);

    await waitFor(() =>
      expect(screen.getByText(/Showing 0 of 0/)).toBeInTheDocument());
  });
});

// The count is always the caller's own jobs, never the venue's — venue-3 read
// 311 under "across this venue" while the venue itself held ~35,000 (#422).
describe('JobList scopes the Total Jobs caption to the caller', () => {
  beforeEach(() => {
    mockVenue.workspace.list.mockClear();
    mockVenue.workspace.slice.mockClear();
    mockAuthenticated = true;
  });
  afterAll(() => { mockAuthenticated = true; });

  it('says "for this user" when signed in', async () => {
    render(<JobList />);
    await waitFor(() => expect(screen.getByText('for this user')).toBeInTheDocument());
    expect(screen.queryByText(/across this venue/i)).not.toBeInTheDocument();
  });

  it('does not claim the venue-wide total when signed out', async () => {
    mockAuthenticated = false;
    render(<JobList />);

    await waitFor(() =>
      expect(screen.getByText('for signed-out callers')).toBeInTheDocument());
    expect(screen.queryByText(/across this venue/i)).not.toBeInTheDocument();
  });
});
