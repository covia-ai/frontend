"use client";

import { SortableTableHead } from "@/components/SortableTableHead";
import { VenuePage } from "@/components/VenuePage";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type UIEvent } from "react";
import { venueScope } from "@/lib/venue-scope";
import { jobPath } from "@/lib/routes";
import { useResolvedVenueContext, type ResolvedVenueContext } from "@/hooks/use-resolved-venue";
import { useActiveJobsLive } from "@/hooks/use-active-jobs-live";
import { isJobFinished, type JobMetadata, type Venue, RunStatus } from "@covia/covia-sdk";
import { formatDurationMs } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScheduledList } from "@/components/ScheduledList";
import { FiltersSheet } from "@/components/FiltersSheet";
import { ListToolbar } from "@/components/ListToolbar";
import { StatTile } from "@/components/StatTile";
import { Button } from "@/components/ui/button";
import { JobRow } from "@/components/jobs/JobRow";
import { JobDetailDrawer } from "@/components/jobs/JobDetailDrawer";
import { TONE_STYLES } from "@/lib/status";
import { jobDurationMs, percentile } from "@/lib/job-visuals";
import { useOperationAdapters } from "@/hooks/use-operation-adapters";
import { Activity, AlertTriangle, CheckCircle2, Gauge, Layers } from "lucide-react";
import { Spinner } from "@/components/ui/shadcn-io/spinner";
import { ErrorDisplay } from "@/components/ErrorDisplay";
import { FILTER_WINDOW, useJobHistory } from "@/hooks/use-job-history";
import {
  jobTrendFromRecords,
  isJobLive,
  countsTowardSuccessRate,
} from "@/lib/job-history";

const STATUS_OPTIONS = [
  RunStatus.PENDING, RunStatus.STARTED, RunStatus.PAUSED, RunStatus.CANCELLED, RunStatus.TIMEOUT,
  RunStatus.REJECTED, RunStatus.AUTH_REQUIRED, RunStatus.INPUT_REQUIRED, RunStatus.COMPLETE, RunStatus.FAILED,
].map((s) => ({ value: s, label: s }));

const DATE_OPTIONS = [
  { value: "today", label: "Today" },
  { value: "thisWeek", label: "This week" },
  { value: "lastWeek", label: "Last week" },
];

const ITEMS_PER_PAGE = 10;

// The tab a deep link asks for — SchedulePickerDialog's "Schedule created"
// toast points at /jobs?tab=scheduled (#230). Read from the URL through
// useSyncExternalStore rather than next/navigation's useSearchParams, so this
// doesn't force the route out of static rendering / require a Suspense
// boundary for what's a one-off query param read: the server snapshot stands
// in during hydration and the URL's answer replaces it without a second
// commit. The URL never changes underneath a mounted list, so there is
// nothing to subscribe to.
const subscribeToNothing = () => () => {};
const readRequestedTab = () =>
  new URLSearchParams(window.location.search).get("tab") === "scheduled" ? "scheduled" : "history";
// Same pattern for a status filter, e.g. /jobs?status=AUTH_REQUIRED from an
// agent's "Waiting on you" link (#364). Read as the raw string so the
// snapshot is stable; unknown statuses are dropped when parsed.
const readRequestedStatus = () => new URLSearchParams(window.location.search).get("status") ?? "";
const KNOWN_STATUSES = new Set<string>(STATUS_OPTIONS.map((o) => o.value));

interface JobListProps {
  venueId?: string;
}

export function JobList({ venueId }: JobListProps = {}) {
  const resolution = useResolvedVenueContext(venueId);
  const { venue } = resolution;
  const requestedTab = useSyncExternalStore(subscribeToNothing, readRequestedTab, () => "history");
  const [chosenTab, setChosenTab] = useState<string | null>(null);
  return (
    <VenuePage resolution={resolution} venueId={venueId} icon={Activity} subject="Jobs">
      {venue && (
        <JobHistory
          key={venueScope(venue)}
          venue={venue}
          resolution={resolution}
          venueId={venueId}
          activeTab={chosenTab ?? requestedTab}
          onTabChange={setChosenTab}
        />
      )}
    </VenuePage>
  );
}

function JobHistory({ venue, venueId, resolution, activeTab, onTabChange }: JobListProps & {
  activeTab: string;
  onTabChange: (tab: string) => void;
  venue: Venue;
  resolution: ResolvedVenueContext;
}) {
  const { auth, isAuthenticated } = resolution;
  const requestedStatusParam = useSyncExternalStore(subscribeToNothing, readRequestedStatus, () => "");
  const requestedStatus = useMemo(
    () => requestedStatusParam.split(",").filter((s) => KNOWN_STATUSES.has(s)),
    [requestedStatusParam],
  );
  // As with the tab, the user's own filter choice replaces the deep link's.
  const [chosenStatus, setStatusFilter] = useState<string[] | null>(null);
  const statusFilter = chosenStatus ?? requestedStatus;
  const [dateFilter, setDateFilter] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState<{ col: "operation" | "date" | "status"; dir: "asc" | "desc" }>({ col: "date", dir: "desc" });

  const toggleSort = (col: "operation" | "date" | "status") =>
    setSort(prev => prev.col === col ? { col, dir: prev.dir === "asc" ? "desc" : "asc" } : { col, dir: "asc" });
  const [refreshTick, setRefreshTick] = useState(0);
  const [drawerJob, setDrawerJob] = useState<JobMetadata | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const scrollBoxRef = useRef<HTMLDivElement | null>(null);
  // Set the moment a grow is requested; cleared when the next fetch settles, so
  // a burst of scroll events can't stack multiple windows at once.
  const growingRef = useRef(false);
  // Resolves each row's true operation adapter from a catalogue index read once
  // per venue (job-free), so a job whose `op` is a content hash (most of them —
  // covia#322) still shows its real adapter icon instead of the generic tile.
  const operationAdapters = useOperationAdapters(venue, isAuthenticated);
  // Infinite scroll: how many of the newest jobs are currently shown. Grows in
  // ITEMS_PER_PAGE steps as the user scrolls the list; the unfiltered fetch
  // reads the newest `visibleCount` from the lattice, filter mode slices its
  // window client-side to the same count. The window is stored with the venue
  // and filters it was grown under, so a change to either starts from the
  // first page in the same render — the feed fetch never sees the stale count.
  const resetKey = `${statusFilter.join(" ")} ${dateFilter.join(" ")} ${debouncedQuery}`;
  const [shown, setShown] = useState({ resetKey, count: ITEMS_PER_PAGE });
  const visibleCount = shown.resetKey === resetKey ? shown.count : ITEMS_PER_PAGE;

  const isInRange = useCallback((date: string, ranges: string[]) => {
    if (ranges.length === 0) return true;
    const target = new Date(date);
    const now = new Date();
    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const startOfThisWeek = new Date(startOfDay(now));
    startOfThisWeek.setDate(startOfThisWeek.getDate() - startOfThisWeek.getDay());
    const startOfLastWeek = new Date(startOfThisWeek);
    startOfLastWeek.setDate(startOfLastWeek.getDate() - 7);

    return ranges.some((range) => {
      if (range === "today") return now.toDateString() === target.toDateString();
      if (range === "thisWeek") return target >= startOfThisWeek && target <= now;
      if (range === "lastWeek") return target >= startOfLastWeek && target < startOfThisWeek;
      return false;
    });
  }, []);

  // Debounce free-text search so typing doesn't fire a fresh window fetch
  // on every keystroke.
  useEffect(() => {
    const id = setTimeout(() => setDebouncedQuery(searchQuery), 300);
    return () => clearTimeout(id);
  }, [searchQuery]);

  const hasFilters = statusFilter.length > 0 || dateFilter.length > 0 || debouncedQuery.trim().length > 0;
  const { current, stats } = useJobHistory(venue, auth, visibleCount, hasFilters, refreshTick);
  const { data: pageData, loading, error: loadError, settled: countsKnown } = current;
  const { data: statsData, settled: statsSettled } = stats;
  const windowRecords = pageData.records;

  // Client-side filtering over the fetched window (filter mode only).
  const filteredRecords = useMemo(() => {
    if (!hasFilters) return null;
    const q = debouncedQuery.trim().toLowerCase();
    return windowRecords
      .filter(m => statusFilter.length === 0 || statusFilter.includes(m.status ?? ""))
      .filter(m => dateFilter.length === 0 || isInRange(m.created ?? "", dateFilter))
      .filter(m => !q || [m.id, m.op, m.name].some(v => v?.toLowerCase().includes(q)));
  }, [hasFilters, windowRecords, statusFilter, dateFilter, debouncedQuery, isInRange]);

  // What the table renders: the server-paged window, or a client-side page
  // of the filtered records.
  const totalCount = pageData.totalCount;
  const matchTotal = filteredRecords ? filteredRecords.length : totalCount;
  const pageRecords = filteredRecords
    ? filteredRecords.slice(0, visibleCount)
    : pageData.records;
  // More to load? Unfiltered: older jobs remain beyond what we've read.
  // Filtered: more rows remain in the fetched (FILTER_WINDOW) snapshot.
  const hasMore = filteredRecords
    ? visibleCount < filteredRecords.length
    : (pageData.records?.length ?? 0) < totalCount;
  // Filter mode only ever sees the newest FILTER_WINDOW jobs; note that at the end.
  const filterWindowCapped = !!filteredRecords && !hasMore && totalCount > FILTER_WINDOW;

  // Headline stats over the recent venue-wide window (STATS_WINDOW), not the
  // current page, so success rate and latency stay stable as you paginate.
  // CANCELLED is user-initiated, not a failure, so it counts as neither.
  const venueStats = useMemo(() => {
    const terminal = statsData.records.filter(j => isJobFinished(j.status as RunStatus));
    const completed = terminal.filter(j => j.status === RunStatus.COMPLETE);
    const failed = terminal.filter(j =>
      j.status !== RunStatus.COMPLETE && countsTowardSuccessRate(j.status));
    // Over completed and failed jobs only: a cancellation is neither (#579).
    const counted = completed.length + failed.length;
    const successRate = counted > 0 ? (completed.length / counted) * 100 : null;
    const durations = terminal
      .map(jobDurationMs)
      .filter((ms): ms is number => ms != null);
    return {
      successRate,
      failures: failed.length,
      p50Ms: percentile(durations, 50),
      p95Ms: percentile(durations, 95),
      sampleSize: terminal.length,
    };
  }, [statsData.records]);

  // Trend sparklines (covia-ai/frontend#225) from the same stats window.
  const jobTrend = useMemo(() => jobTrendFromRecords(statsData.records), [statsData.records]);

  // Longest duration on the visible page, so the latency bars are comparable
  // within a page (a relative scale reads better than an absolute one here).
  const pageMaxMs = useMemo(() => {
    const ds = pageRecords.map(jobDurationMs).filter((ms): ms is number => ms != null);
    return ds.length ? Math.max(...ds) : 0;
  }, [pageRecords]);

  const statsWindowCaption = venueStats.sampleSize > 0
    ? `last ${venueStats.sampleSize} jobs`
    : undefined;
  // The stats read is skipped entirely when there are no jobs, so "no jobs"
  // is itself a complete answer for the stats tiles — but only once the count
  // that decided it is known.
  const statsKnown = statsSettled || (countsKnown && totalCount === 0);

  // Sort once, shared by the desktop table and the mobile card list.
  const sortedRecords = useMemo(() => [...pageRecords].sort((a, b) => {
    let cmp = 0;
    if (sort.col === "date") cmp = new Date(a.created ?? "").getTime() - new Date(b.created ?? "").getTime();
    else if (sort.col === "operation") cmp = (a.name ?? "").localeCompare(b.name ?? "");
    else if (sort.col === "status") cmp = (a.status ?? "").localeCompare(b.status ?? "");
    return sort.dir === "asc" ? cmp : -cmp;
  }), [pageRecords, sort]);

  // Live-stream the active rows on this page so their status flips instantly
  // (the detail view already streams; this brings the list up to parity).
  const activeIds = useMemo(
    () => sortedRecords.filter(j => isJobLive(j.status)).map(j => j.id ?? "").filter(Boolean),
    [sortedRecords],
  );
  const liveJobs = useActiveJobsLive(venue, activeIds);

  // Grow the window by one page. Guarded so scroll bursts don't stack windows.
  const maybeLoadMore = useCallback(() => {
    if (!hasMore || loading || growingRef.current) return;
    growingRef.current = true;
    setShown((previous) => ({
      resetKey,
      count: (previous.resetKey === resetKey ? previous.count : ITEMS_PER_PAGE) + ITEMS_PER_PAGE,
    }));
  }, [hasMore, loading, resetKey]);

  // Clear the grow guard once a fetch settles (unfiltered) or immediately
  // (filtered has no fetch), so the next scroll can load again.
  useEffect(() => {
    if (!loading) growingRef.current = false;
  }, [loading, pageData, visibleCount]);

  const onBoxScroll = useCallback((e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 250) maybeLoadMore();
  }, [maybeLoadMore]);

  // Stable so a memoised JobRow only re-renders when its own job/live changes.
  const handleOpenJob = useCallback((job: JobMetadata) => setDrawerJob(job), []);
  const handleJobChanged = useCallback(() => setRefreshTick((t) => t + 1), []);

  // Also grow when the sentinel scrolls into view within the list box (covers a
  // tall viewport where the initial window doesn't fill the scroll area).
  useEffect(() => {
    const el = sentinelRef.current;
    const root = scrollBoxRef.current;
    if (!el || !root || !hasMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => { if (entries[0]?.isIntersecting) maybeLoadMore(); },
      { root, rootMargin: "200px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, maybeLoadMore, pageRecords.length]);

  // Poll every 5 s when there are active jobs on the current page.
  useEffect(() => {
    const hasActive = pageRecords.some(j => isJobLive(j.status));
    if (!hasActive) return;
    const id = setInterval(() => setRefreshTick(t => t + 1), 5000);
    return () => clearInterval(id);
  }, [pageRecords]);

  return (
    <>
      <Tabs value={activeTab} onValueChange={onTabChange} className="mt-2">
        <TabsList data-testid="jobs-tabs">
          <TabsTrigger value="history" data-testid="jobs-tab-history">History</TabsTrigger>
          <TabsTrigger value="scheduled" data-testid="jobs-tab-scheduled">Scheduled</TabsTrigger>
        </TabsList>
        <TabsContent value="scheduled">
          <ScheduledList venue={venue} ownDid={auth?.did} venueId={venueId} />
        </TabsContent>
        <TabsContent value="history">
      {/* Full-height column so the stat tiles pin to the viewport bottom via
          mt-auto: they hold position across pagination/refresh (short pages
          and the loading state leave slack instead of pulling them up) and
          scroll off naturally when the table outgrows the viewport. */}
      <div className="flex h-[calc(100vh-6rem)] flex-col items-center mt-2 bg-background">
        <ListToolbar
          className="mt-4"
          actions={
            <FiltersSheet
              search={{ value: searchQuery, onChange: setSearchQuery, placeholder: "Search by id, operation, or name..." }}
              groups={[
                { label: "Status", options: STATUS_OPTIONS, selected: statusFilter, onChange: setStatusFilter },
                { label: "Date", options: DATE_OPTIONS, selected: dateFilter, onChange: setDateFilter },
              ]}
            />
          }
          summary={
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {countsKnown
                ? <span>Showing {pageRecords.length} of {matchTotal}</span>
                : <span className="text-muted-foreground">Counting jobs…</span>}
              {/* One honest place for the read scopes: filters only ever see the
                  newest FILTER_WINDOW, and the headline stats are over the recent
                  STATS_WINDOW — surfaced up-front rather than scattered. */}
              {hasFilters && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                  filtering newest {FILTER_WINDOW}
                </span>
              )}
              {venueStats.sampleSize > 0 && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                  stats over last {venueStats.sampleSize}
                </span>
              )}
              {hasFilters && matchTotal === 0 && !loading && (
                <span className="text-muted-foreground">— no jobs match this filter</span>
              )}
            </span>
          }
        />
        {loadError && <ErrorDisplay error={loadError} className="mb-4 w-full" />}
        {/* The table box and pagination stay mounted while loading, and
            refreshes keep the previous rows visible (stale-while-refresh) —
            the spinner only appears when there is nothing to show yet — so
            pagination and the poll never collapse or shift the layout. */}
        <div
          ref={scrollBoxRef}
          onScroll={onBoxScroll}
          className="w-full flex-1 min-h-[45vh] border border-border rounded-lg shadow-md overflow-auto"
        >
        {loading && pageRecords.length === 0 ? (
          <div className="flex items-center justify-center min-h-[45vh] w-full">
            <Spinner variant="ellipsis" className="text-primary" size={40} />
          </div>
        ) : (
        <>
        <Table className="hidden md:table">
          <TableHeader>
            <TableRow className="bg-secondary hover:bg-secondary rounded-full text-secondary-foreground ">
              <SortableTableHead direction={sort.col === "operation" ? sort.dir : undefined} onSort={() => toggleSort("operation")}>
                Operation
              </SortableTableHead>
              <SortableTableHead direction={sort.col === "date" ? sort.dir : undefined} onSort={() => toggleSort("date")}>
                Started
              </SortableTableHead>
              <TableHead scope="col" className="text-inherit text-left">Duration</TableHead>
              <SortableTableHead direction={sort.col === "status" ? sort.dir : undefined} onSort={() => toggleSort("status")}>
                Status
              </SortableTableHead>
              <TableHead scope="col" className="text-inherit w-10 text-right"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>

          <TableBody className="[&_tr:last-child]:border-b!">
            {pageRecords.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="h-[38vh] text-center text-muted-foreground">
                  No jobs found
                </TableCell>
              </TableRow>
            ) : sortedRecords.map((job) => (
              <JobRow
                key={job.id}
                variant="table"
                job={job}
                venue={venue}
                live={liveJobs[job.id ?? ""]}
                adapter={operationAdapters.adapterFor(job.op)}
                maxMs={pageMaxMs}
                onOpen={handleOpenJob}
                onChanged={handleJobChanged}
              />
            ))}
          </TableBody>
        </Table>
        {/* Mobile: stacked cards so nothing hides behind a horizontal scroll. */}
        <div className="divide-y divide-border md:hidden">
          {sortedRecords.length === 0 ? (
            <div className="flex h-[38vh] items-center justify-center text-muted-foreground">No jobs found</div>
          ) : sortedRecords.map((job) => (
            <JobRow
              key={job.id}
              variant="card"
              job={job}
              venue={venue}
              live={liveJobs[job.id ?? ""]}
              adapter={operationAdapters.adapterFor(job.op)}
              maxMs={pageMaxMs}
              onOpen={handleOpenJob}
              onChanged={handleJobChanged}
            />
          ))}
        </div>
        {/* Infinite scroll: reaching here loads the next window of older jobs. */}
        <div className="flex items-center justify-center py-3">
          {hasMore ? (
            <Button variant="ghost" size="sm" className="gap-2 text-muted-foreground" onClick={maybeLoadMore} disabled={loading}>
              {loading ? <Spinner variant="ellipsis" size={16} /> : null}
              Load older jobs
            </Button>
          ) : filterWindowCapped ? (
            <span className="text-xs text-muted-foreground">
              Showing the most recent {FILTER_WINDOW} jobs — deeper filtering isn&apos;t supported yet.
            </span>
          ) : pageRecords.length > 0 ? (
            <span className="text-xs text-muted-foreground">End of jobs</span>
          ) : null}
          <div ref={sentinelRef} className="h-px w-px" aria-hidden />
        </div>
        </>
        )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 w-full shrink-0 pt-4">
          <StatTile
            icon={Layers}
            label="Total Jobs"
            value={countsKnown ? totalCount.toLocaleString() : "–"}
            // Always the caller's own jobs, never the venue's. Signed out the
            // caller is the venue's shared public identity, so the count is the
            // jobs run without signing in — venue-3 reads 311 here while the
            // venue itself holds ~35,000 (#422).
            caption={isAuthenticated ? "for this user" : "for signed-out callers"}
          />
          <StatTile
            icon={CheckCircle2}
            label="Success Rate"
            value={venueStats.successRate != null ? `${Math.round(venueStats.successRate)}%` : "–"}
            caption={statsWindowCaption}
            iconClassName={TONE_STYLES.success.text}
            trend={jobTrend ? {
              data: jobTrend.successRate,
              formatValue: (v) => `${Math.round(v)}%`,
            } : undefined}
          />
          <StatTile
            icon={Gauge}
            label="Latency (p50)"
            value={fmtDurationMs(venueStats.p50Ms)}
            caption={venueStats.p95Ms != null ? `p95 ${fmtDurationMs(venueStats.p95Ms)}` : statsWindowCaption}
            trend={jobTrend ? {
              data: jobTrend.avgDurationMs,
              formatValue: (v) => fmtDurationMs(v),
            } : undefined}
          />
          <StatTile
            icon={AlertTriangle}
            label="Failures"
            value={statsKnown ? venueStats.failures.toLocaleString() : "–"}
            caption={statsWindowCaption}
            iconClassName={statsKnown && venueStats.failures > 0
              ? TONE_STYLES.failure.text
              : TONE_STYLES.neutral.text}
          />
        </div>
      </div>
        </TabsContent>
      </Tabs>
      <JobDetailDrawer
        job={drawerJob}
        venue={venue}
        fullHref={drawerJob ? jobPath(venueId ? venue.venueId : undefined, drawerJob.id ?? "") : undefined}
        onOpenChange={(open) => { if (!open) setDrawerJob(null); }}
        onChanged={() => setRefreshTick(t => t + 1)}
      />
    </>
  );
}

/** Format a millisecond duration the way the table cells do. */
function fmtDurationMs(ms: number | null): string {
  return ms == null ? "–" : formatDurationMs(ms);
}

