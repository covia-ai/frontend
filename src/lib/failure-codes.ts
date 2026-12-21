import { ErrorCodes, GridError, JobFailedError } from "@covia/covia-sdk";

/**
 * What a job failure's `errorCode` tells a user. The venue (covia 0.13) may
 * give a failed job a machine-readable `errorCode` and an `info` map beside
 * its `error` text. The code is the adapter's own, so only the ones the venue
 * documents are explained here; for any other code the `error` text stands.
 */
export type FailureExplanation = {
  /** One line naming what happened. */
  summary: string;
  /** What the user can do about it, when there is something. */
  hint?: string;
};

export type FailureFacts = {
  errorCode?: string;
  info?: Record<string, unknown>;
};

function infoText(info: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = info?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** The explanation for a known failure code, or null for none or an unknown one. */
export function explainFailureCode({ errorCode, info }: FailureFacts): FailureExplanation | null {
  switch (errorCode) {
    case ErrorCodes.MODEL_DECLINED: {
      const provider = infoText(info, "provider");
      const model = infoText(info, "model");
      const category = infoText(info, "category");
      const who = provider && model ? `${provider} (${model})` : provider ?? model ?? "The model provider";
      return {
        summary: "The model provider declined this message",
        hint:
          `${who} declined to answer${category ? ` (${category})` : ""}. ` +
          "The conversation can continue: the model sees a notice in place of the declined message.",
      };
    }
    case ErrorCodes.AGENT_UNKNOWN_SESSION:
      return {
        summary: "This conversation could not be found",
        hint: "It may have been deleted, or it belongs to someone else. Start a new chat.",
      };
    case ErrorCodes.AGENT_SUSPENDED:
      return {
        summary: "The agent is suspended",
        hint: "It cannot reply until it is resumed. Resume it from the status panel.",
      };
    default:
      return null;
  }
}

/** The `errorCode` and `info` an error carries: from a failed job, a failed
 *  direct run, or an error wrapping either as its `cause`. */
export function failureFacts(error: unknown): FailureFacts {
  const source =
    error instanceof JobFailedError || error instanceof GridError
      ? error
      : error instanceof Error && (error.cause instanceof JobFailedError || error.cause instanceof GridError)
        ? error.cause
        : null;
  return source ? { errorCode: source.errorCode, info: source.info } : {};
}

/** An error's known failure code as one sentence, or null when it has none. */
export function explainFailure(error: unknown): string | null {
  const explained = explainFailureCode(failureFacts(error));
  if (!explained) return null;
  return explained.hint ? `${explained.summary}. ${explained.hint}` : `${explained.summary}.`;
}
