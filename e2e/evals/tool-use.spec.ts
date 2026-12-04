import {
  MODEL_SECRET,
  REPLY_TIMEOUT,
  askAssistantFromHome,
  describeCalls,
  errorToasts,
  replies,
  shownReplies,
  tag,
  test,
  toolCalls,
  waitForReplies,
} from "./fixtures";

// Tool use: the assistant answers from the venue's data, through its tools,
// not from guesses. The values are planted per run, so a right answer can
// only come from reading them.

const READS = /covia_(read|list|inspect|slice)/;

test.describe("Tool use", () => {
  test("lists the keys in my workspace", async ({ page, signIn, user, modelKey, recorder }) => {
    const t = tag();
    const keys = [`eval-orchard-${t}`, `eval-harbour-${t}`, `eval-lantern-${t}`];
    for (const key of keys) await user.api.workspace.write(`w/${key}`, `value of ${key}`);
    await user.api.secrets.set(MODEL_SECRET, modelKey);
    await signIn();

    await askAssistantFromHome(page, "Which keys are in my workspace under w? List their names only.");
    const { transcript, done } = await waitForReplies(user, "assistant", 1);
    recorder.check(`a reply within ${REPLY_TIMEOUT / 1000} s`, done);
    await recorder.captureTranscript(user, "assistant");

    const calls = toolCalls(transcript);
    recorder.check(
      "reads the workspace with a tool",
      calls.some((c) => READS.test(c.name) && String(c.args.path ?? "").replace(/^\//, "").startsWith("w")),
      describeCalls(calls),
    );
    const reply = replies(transcript).at(-1) ?? "";
    const missing = keys.filter((k) => !reply.includes(k));
    recorder.check("names every key", missing.length === 0, missing.join(", ") || undefined);
    const invented = [...new Set(reply.match(/eval-[a-z]+-[a-z0-9]+/g) ?? [])].filter((k) => !keys.includes(k));
    recorder.check("names no key that isn't there", invented.length === 0, invented.join(", ") || undefined);
    recorder.check("the chat shows the reply", (await shownReplies(page)) >= 1);
    recorder.check("no error toast", (await errorToasts(page)).length === 0);
    await recorder.finish();
  });

  test("reads an exact value", async ({ page, signIn, user, modelKey, recorder }) => {
    const region = `eval-region-${tag()}`;
    await user.api.workspace.write("w/eval-deploy", { region, replicas: 7, owner: "platform" });
    await user.api.secrets.set(MODEL_SECRET, modelKey);
    await signIn();

    await askAssistantFromHome(page, "Which region and how many replicas does w/eval-deploy set?");
    const { transcript, done } = await waitForReplies(user, "assistant", 1);
    recorder.check(`a reply within ${REPLY_TIMEOUT / 1000} s`, done);
    await recorder.captureTranscript(user, "assistant");

    const calls = toolCalls(transcript);
    recorder.check(
      "reads w/eval-deploy with a tool",
      calls.some((c) => READS.test(c.name) && String(c.args.path ?? "").includes("eval-deploy")),
      describeCalls(calls),
    );
    const reply = replies(transcript).at(-1) ?? "";
    recorder.check("gives the exact region", reply.includes(region), reply.slice(0, 200));
    recorder.check("gives the replica count", /\b7\b|\bseven\b/i.test(reply));
    recorder.check("the chat shows the reply", (await shownReplies(page)) >= 1);
    await recorder.finish();
  });
});
