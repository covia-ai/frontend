"use client";

import { useId, useState } from "react";
import { Clock } from "lucide-react";
import { NotFoundError, type Venue } from "@covia/covia-sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useVenueRead } from "@/hooks/use-venue-read";
import { getVenueStatus } from "@/lib/venue-registry";
import { jobFailure, notifyError, notifySuccess } from "@/lib/notify";

type TimezoneState = {
  /** The venue takes user settings: it reports `venueVersion` (covia 0.13). */
  supported: boolean;
  /** The venue's own zone, which applies when the user sets none. */
  venueZone?: string;
  /** The user's zone setting, if any. */
  userZone?: string;
};

const UNSUPPORTED: TimezoneState = { supported: false };

/** The zones this browser knows, for suggestions; empty where it cannot say. */
function knownZones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  try {
    return intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    return [];
  }
}

function browserZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The user's time zone on a venue (covia#801): the zone their agents are told
 * today's date in, else the venue's. Shown only on venues that take user
 * settings, so an older venue never offers a control that cannot save.
 */
export function TimezoneSetting({ venue, did }: { venue: Venue; did: string }) {
  const { data, reload } = useVenueRead<TimezoneState>({
    venue,
    initial: UNSUPPORTED,
    notify: false,
    failureTitle: "Unable to load your time zone",
    load: async (target) => {
      const status = await getVenueStatus(target);
      if (status?.venueVersion === undefined) return UNSUPPORTED;
      // A user the venue has not registered yet has no settings.
      const info = await target.users.info(did).catch((error: unknown) => {
        if (error instanceof NotFoundError) return null;
        throw error;
      });
      return { supported: true, venueZone: status.timezone, userZone: info?.config?.timezone };
    },
  });

  // Hidden until the first read settles; a reload after a save keeps showing
  // the previous value rather than flickering out.
  if (!data.supported) return null;
  // Remount the form when the saved value changes, so its draft starts from it.
  return (
    <TimezoneForm
      key={data.userZone ?? ""}
      venue={venue}
      venueZone={data.venueZone}
      userZone={data.userZone}
      onSaved={reload}
    />
  );
}

function TimezoneForm({
  venue,
  venueZone,
  userZone,
  onSaved,
}: {
  venue: Venue;
  venueZone?: string;
  userZone?: string;
  onSaved: () => void;
}) {
  const inputId = useId();
  const listId = useId();
  const [draft, setDraft] = useState(userZone ?? "");
  const [saving, setSaving] = useState(false);
  const zones = knownZones();
  const local = browserZone();
  const trimmed = draft.trim();

  const save = async (change: () => Promise<unknown>, done: string) => {
    setSaving(true);
    try {
      await change();
      notifySuccess(done);
      onSaved();
    } catch (error: unknown) {
      notifyError("Unable to save your time zone", jobFailure(error, venue.venueId).reason);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="border rounded-lg p-4 space-y-3" data-testid="timezone-setting">
      <h3 className="text-sm font-semibold flex items-center gap-2">
        <Clock size={16} className="text-blue-500" />
        Time zone
      </h3>
      <p className="text-xs text-muted-foreground">
        Your agents on this venue are told today&apos;s date in this zone.
        {" "}
        {userZone
          ? <>Yours is <span data-testid="timezone-current">{userZone}</span>.</>
          : <>You have not set one, so the venue&apos;s{venueZone ? <> (<span data-testid="timezone-venue">{venueZone}</span>)</> : null} applies.</>}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={inputId} className="sr-only">Time zone</label>
        <Input
          id={inputId}
          data-testid="timezone-input"
          className="max-w-xs"
          list={zones.length > 0 ? listId : undefined}
          placeholder={local ?? "Europe/London, +01:00 or UTC"}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={saving}
        />
        {zones.length > 0 && (
          <datalist id={listId}>
            {zones.map((zone) => <option key={zone} value={zone} />)}
          </datalist>
        )}
        <Button
          size="sm"
          data-testid="timezone-save"
          disabled={saving || !trimmed || trimmed === userZone}
          onClick={() => void save(() => venue.users.updateConfig({ set: { timezone: trimmed } }), "Time zone saved")}
        >
          Save
        </Button>
        {local && local !== userZone && (
          <Button
            size="sm"
            variant="outline"
            data-testid="timezone-use-browser"
            disabled={saving}
            onClick={() => setDraft(local)}
          >
            Use this device&apos;s ({local})
          </Button>
        )}
        {userZone && (
          <Button
            size="sm"
            variant="ghost"
            data-testid="timezone-clear"
            disabled={saving}
            onClick={() => void save(() => venue.users.updateConfig({ remove: ["timezone"] }), "Time zone cleared")}
          >
            Use the venue&apos;s
          </Button>
        )}
      </div>
    </div>
  );
}
