import { DEFAULT_AGENT_ID } from "@/config/agents";
import {
  agentIdProblem,
  defaultForkId,
  isReservedAgentId,
  isValidAgentId,
  slugifyAgentId,
} from "@/lib/agent-id";

describe("slugifyAgentId", () => {
  it.each([
    ["Customer Support Agent", "customer-support-agent"],
    ["  Spaced   out  ", "spaced-out"],
    ["Réfund & Returns!", "rfund-returns"],
    ["--already--slugged--", "already-slugged"],
    ["", ""],
  ])("turns %p into %p", (name, id) => {
    expect(slugifyAgentId(name)).toBe(id);
  });
});

describe("isReservedAgentId", () => {
  it("reserves only the workspace prompt bar's agent", () => {
    expect(isReservedAgentId(DEFAULT_AGENT_ID)).toBe(true);
    expect(isReservedAgentId(`${DEFAULT_AGENT_ID}-2`)).toBe(false);
  });
});

describe("isValidAgentId", () => {
  it.each(["a", "Support.Agent_2-b", "0", "-", "."])("takes %p", (id) => {
    expect(isValidAgentId(id)).toBe(true);
  });

  it.each(["", "my agent", "my-agent!", "a/b", "a:b", "réfund", "日本語", "a\n"])("refuses %p", (id) => {
    expect(isValidAgentId(id)).toBe(false);
  });
});

describe("agentIdProblem", () => {
  it("is null only for an id a new agent can have", () => {
    expect(agentIdProblem("writer")).toBeNull();
    expect(agentIdProblem(DEFAULT_AGENT_ID)).toMatch(/reserved/);
    expect(agentIdProblem("my agent!")).toMatch(/only/);
    expect(agentIdProblem("")).toMatch(/enter/i);
  });
});

describe("defaultForkId", () => {
  it.each([
    ["writer", "writer-fork"],
    ["Writer_v1.2", "Writer_v1.2-fork"],
    ["my agent!", "my-agent-fork"],
    ["team/writer", "team-writer-fork"],
    ["日本語", "agent-fork"],
  ])("offers %p as %p", (source, fork) => {
    expect(defaultForkId(source)).toBe(fork);
    expect(isValidAgentId(fork)).toBe(true);
  });
});
