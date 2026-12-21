'use client'

import { useState } from "react";
import { AlertCircle, ChevronDown, ChevronUp } from "lucide-react";
import { friendlyError } from "@/lib/utils";
import { explainFailureCode } from "@/lib/failure-codes";

interface ErrorDisplayProps {
  error: string;
  /** A failed job's `errorCode` (covia 0.13). A known code names the problem
   *  in place of a guess from the error's wording. */
  errorCode?: string;
  /** A failed job's `info`: structured facts about the failure. */
  info?: Record<string, unknown>;
  className?: string;
}

function infoValue(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

export const ErrorDisplay = ({ error, errorCode, info, className = "" }: ErrorDisplayProps) => {
  const [showDetail, setShowDetail] = useState(false);
  const guessed = friendlyError(error);
  const explained = explainFailureCode({ errorCode, info });
  const summary = explained?.summary ?? guessed.summary;
  const detail = guessed.detail;
  const infoEntries = info ? Object.entries(info) : [];
  const hasDetail = summary !== detail || errorCode !== undefined || infoEntries.length > 0;

  return (
    <div className={`text-destructive ${className}`} data-testid="error-display">
      <div className="flex items-center space-x-2">
        <AlertCircle size={16} className="shrink-0" />
        <span className="text-sm font-medium">{summary}</span>
        {hasDetail && (
          <button
            data-testid="error-detail-toggle"
            onClick={() => setShowDetail(!showDetail)}
            className="text-xs text-muted-foreground underline flex items-center space-x-1 hover:text-foreground"
          >
            <span>{showDetail ? "Hide" : "Details"}</span>
            {showDetail ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}
      </div>
      {explained?.hint && (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="error-hint">{explained.hint}</p>
      )}
      {showDetail && hasDetail && (
        <div className="mt-2 space-y-1 text-xs text-muted-foreground bg-muted p-2 rounded-md font-mono break-all">
          <div data-testid="error-detail-text">{detail}</div>
          {errorCode !== undefined && (
            <div data-testid="error-code">Code: {errorCode}</div>
          )}
          {infoEntries.length > 0 && (
            <dl data-testid="error-info" className="grid grid-cols-[auto_1fr] gap-x-2">
              {infoEntries.map(([key, value]) => (
                <div key={key} className="contents">
                  <dt>{key}</dt>
                  <dd>{infoValue(value)}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </div>
  );
};
