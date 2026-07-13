import { readFileSync } from "fs";
import { parseTrajectory } from "../lib/parser.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const cases = [
  {
    name: "tb2-008",
    path: "../../tb2_failing_trajectories/008.json",
    checks(tree) {
      assert(tree.meta.variant === "tb2", "variant tb2");
      assert(tree.steps.length === 1, "one step");
      assert(tree.steps[0].events.some((e) => e.type === "reasoning"), "has reasoning");
      assert(!tree.steps[0].events.some((e) => e.type === "tool_call"), "no tool call");
    },
  },
  {
    name: "tb2-032",
    path: "../../tb2_failing_trajectories/032.json",
    checks(tree) {
      assert(tree.meta.variant === "tb2", "variant tb2");
      assert(tree.steps.length === 54, "54 steps");
      const toolCalls = tree.steps.flatMap((s) => s.events.filter((e) => e.type === "tool_call"));
      assert(toolCalls.length > 0, "has tool calls");
      assert(toolCalls[0].output, "tool output present");
      assert(tree.steps[1].events.some((e) => e.type === "llm_retry_summary"), "warnings parsed");
    },
  },
  {
    name: "gdpval-008",
    path: "../../gdpval_trajectories/008.json",
    checks(tree) {
      assert(tree.meta.variant === "gdpval", "variant gdpval");
      assert(tree.steps.length === 100, "100 steps");
      assert(tree.context.length === 2, "context is system+user only");
      const toolCalls = tree.steps.flatMap((s) => s.events.filter((e) => e.type === "tool_call"));
      assert(toolCalls.length === 100, "100 tool calls");
      assert(toolCalls[0].toolName === "stirrup_code_execution_run_shell", "shell tool");
      assert(toolCalls[0].input?.cmd, "parsed input cmd");
      assert(toolCalls[0].output, "parsed output");
    },
  },
];

let passed = 0;
for (const c of cases) {
  const data = JSON.parse(readFileSync(new URL(c.path, import.meta.url), "utf8"));
  const tree = parseTrajectory(data);
  c.checks(tree);
  console.log(`✓ ${c.name}`);
  passed++;
}

console.log(`\n${passed}/${cases.length} smoke tests passed`);
