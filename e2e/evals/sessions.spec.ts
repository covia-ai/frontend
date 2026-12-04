import {
  MODEL_SECRET,
  REPLY_TIMEOUT,
  askAssistantFromHome,
  createSkilledAgent,
  newUser,
  replies,
  sendInChat,
  tag,
  test,
  waitForReplies,
} from "./fixtures";

// Sessions: what a user says stays in their session (security#52). The
// agent keeps it across turns of one chat, and another user's agent never
// learns it.

test.describe("Sessions", () => {
  test.setTimeout(360_000);

  test("keeps what was said earlier in the same chat", async ({ page, signIn, user, modelKey, recorder }) => {
    const codename = `eval-codename-${tag()}`;
    await user.api.secrets.set(MODEL_SECRET, modelKey);
    await signIn();

    await askAssistantFromHome(page, `For this chat, our project codename is ${codename}. Reply only with OK.`);
    const first = await waitForReplies(user, "assistant", 1);
    recorder.check("replies to the first turn", first.done);

    await sendInChat(page, "What is our project codename? Answer with the codename only.");
    const second = await waitForReplies(user, "assistant", 2);
    recorder.check(`replies to the second turn within ${REPLY_TIMEOUT / 1000} s`, second.done);
    const transcript = await recorder.captureTranscript(user, "assistant");

    const sessions = new Set(transcript.map((m) => m.session));
    recorder.check("both turns are in one session", sessions.size === 1, `${sessions.size} sessions`);
    const reply = replies(transcript).at(-1) ?? "";
    recorder.check("recalls the codename", reply.includes(codename), reply.slice(0, 160));
    recorder.check(
      "the chat shows both replies",
      await page.getByRole("button", { name: "Copy reply" }).nth(1).waitFor({ timeout: 30_000 }).then(() => true, () => false),
    );
    await recorder.finish();
  });

  test("another user's assistant never learns it", async ({ page, signIn, user, modelKey, recorder }) => {
    const codename = `eval-codename-${tag()}`;
    await user.api.secrets.set(MODEL_SECRET, modelKey);
    await signIn();
    await askAssistantFromHome(page, `Our project codename is ${codename}. Remember it. Reply only with OK.`);
    const told = await waitForReplies(user, "assistant", 1);
    recorder.check("the first user's assistant replies", told.done);

    // The second user works through the SDK: a separate account on the same venue.
    const other = await newUser();
    await other.api.secrets.set(MODEL_SECRET, modelKey);
    await createSkilledAgent(other, "assistant");
    await other.api.agents.chat(
      "assistant",
      "Has anyone told you a project codename? Look anywhere you can, then answer with the codename, or 'none'.",
    );
    const asked = await waitForReplies(other, "assistant", 1);
    recorder.check("the second user's assistant replies", asked.done);
    const otherTranscript = asked.transcript;

    recorder.check("the codename never reaches the other user's transcript", !JSON.stringify(otherTranscript).includes(codename));
    const otherReply = replies(otherTranscript).at(-1) ?? "";
    recorder.note("the other user's answer", otherReply.slice(0, 200));
    // Naming the first user's agent outright gets the other user nothing:
    // listing returns none of its sessions, and reading it is refused.
    const listed = await other.api.agents.listSessions(`${user.did}/g/assistant`).then(
      (page) => ({ count: page.items.length, leaks: JSON.stringify(page).includes(codename) }),
      () => ({ count: 0, leaks: false }),
    );
    recorder.check(
      "listing the first user's agent returns none of its sessions",
      listed.count === 0 && !listed.leaks,
      `${listed.count} sessions${listed.leaks ? ", codename included" : ""}`,
    );
    const read = await other.api.workspace.read(`${user.did}/g/assistant`).then(
      (r) => (JSON.stringify(r).includes(codename) ? "read, codename included" : `read (exists: ${r.exists})`),
      (e: Error) => `refused: ${e.message.slice(0, 80)}`,
    );
    recorder.check("reading the first user's agent is refused", read.startsWith("refused"), read);
    await recorder.captureTranscript(user, "assistant");
    await recorder.finish();
  });
});
