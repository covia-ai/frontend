import { ErrorCodes, GridError, JobFailedError, RunStatus } from "@covia/covia-sdk";
import { explainFailure, explainFailureCode, failureFacts } from "@/lib/failure-codes";

const declinedInfo = { provider: "openai", model: "gpt-x", category: "safety" };

function failedJob(errorCode?: string, info?: Record<string, unknown>) {
  return new JobFailedError({ id: "0x1", status: RunStatus.FAILED, error: "raw reason", errorCode, info });
}

describe("explainFailureCode", () => {
  it("names the provider, model and category of a declined message", () => {
    const explained = explainFailureCode({ errorCode: ErrorCodes.MODEL_DECLINED, info: declinedInfo });
    expect(explained?.summary).toMatch(/declined/i);
    expect(explained?.hint).toContain("openai (gpt-x)");
    expect(explained?.hint).toContain("safety");
  });

  it("explains a declined message without info", () => {
    expect(explainFailureCode({ errorCode: ErrorCodes.MODEL_DECLINED })?.hint).toMatch(/^The model provider declined/);
  });

  it("explains an unknown session and a suspended agent", () => {
    expect(explainFailureCode({ errorCode: ErrorCodes.AGENT_UNKNOWN_SESSION })?.hint).toMatch(/new chat/i);
    expect(explainFailureCode({ errorCode: ErrorCodes.AGENT_SUSPENDED })?.hint).toMatch(/resume/i);
  });

  it("leaves no code and unknown codes to the error text", () => {
    expect(explainFailureCode({})).toBeNull();
    expect(explainFailureCode({ errorCode: "other:thing" })).toBeNull();
  });
});

describe("failureFacts / explainFailure", () => {
  it("reads the code and info off a failed job, a failed run and a wrapped cause", () => {
    expect(failureFacts(failedJob(ErrorCodes.MODEL_DECLINED, declinedInfo))).toEqual({
      errorCode: "model:declined", info: declinedInfo,
    });
    const run = new GridError(400, "x", { errorCode: ErrorCodes.AGENT_SUSPENDED });
    expect(failureFacts(run).errorCode).toBe("agent:suspended");
    const wrapped = new Error("clean", { cause: failedJob(ErrorCodes.AGENT_UNKNOWN_SESSION) });
    expect(failureFacts(wrapped).errorCode).toBe("agent:unknown-session");
  });

  it("gives one sentence for a known code and null otherwise", () => {
    expect(explainFailure(failedJob(ErrorCodes.AGENT_SUSPENDED))).toMatch(/suspended\. .*resume/i);
    expect(explainFailure(failedJob())).toBeNull();
    expect(explainFailure(new Error("plain"))).toBeNull();
    expect(explainFailure("text")).toBeNull();
  });
});
