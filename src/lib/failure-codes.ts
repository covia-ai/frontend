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
  /** The failure's own text, where the explanation is shown without it. */
  error?: string;
};

function infoText(info: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = info?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

/** "openai (gpt-x)", or whichever of the two is known. */
function providerName(info: Record<string, unknown> | undefined): string {
  const provider = infoText(info, "provider");
  const model = infoText(info, "model");
  return provider && model ? `${provider} (${model})` : provider ?? model ?? "The model provider";
}

/** The explanation for a known failure code, or null for none or an unknown one. */
export function explainFailureCode({ errorCode, info, error }: FailureFacts): FailureExplanation | null {
  switch (errorCode) {
    case ErrorCodes.MODEL_DECLINED: {
      const category = infoText(info, "category");
      return {
        summary: "The model provider declined this message",
        hint:
          `${providerName(info)} declined to answer${category ? ` (${category})` : ""}. ` +
          "The conversation can continue: the model sees a notice in place of the declined message.",
      };
    }
    case ErrorCodes.MODEL_NOT_SENT:
      return {
        summary: "The model provider could not be reached",
        hint: `${providerName(info)} received nothing, so it is safe to try again.`,
      };
    case ErrorCodes.MODEL_NO_RESPONSE:
      return {
        summary: "The model's reply did not finish",
        hint:
          "The connection broke or timed out. " +
          `${providerName(info)} may still have run the request and charged for it.`,
      };
    case ErrorCodes.MODEL_PROVIDER_ERROR: {
      const status = info?.httpStatus;
      const wait = info?.retryAfter;
      // The venue's text already names the provider, the status and the
      // provider's own reason.
      const reason = error?.replace(/^Transition failed:\s*/, "").trim().replace(/\.$/, "");
      const said = reason ||
        `${providerName(info)} could not answer${typeof status === "number" ? ` (HTTP ${status})` : ""}`;
      return {
        summary: "The model provider returned an error",
        hint:
          `${said}.` +
          (typeof wait === "number" && wait > 0
            ? ` Wait ${wait} second${wait === 1 ? "" : "s"} before trying again.`
            : ""),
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
  const failed =
    error instanceof JobFailedError ? error
      : error instanceof Error && error.cause instanceof JobFailedError ? error.cause
        : null;
  const reason = failed?.jobData.error;
  const explained = explainFailureCode({
    ...failureFacts(error),
    ...(typeof reason === "string" ? { error: reason } : {}),
  });
  if (!explained) return null;
  return explained.hint ? `${explained.summary}. ${explained.hint}` : `${explained.summary}.`;
}
