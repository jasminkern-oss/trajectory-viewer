/**
 * Parse APEX trajectory JSON into a normalized event tree for rendering.
 */

export function parseTrajectory(data) {
  const messages = data.trajectory_messages || [];
  const usageMetrics = data.trajectory_output?.usage_metrics || {};
  const callLog = usageMetrics.call_log || [];

  const variant = detectVariant(messages);
  const context = extractContext(messages);
  const steps = variant === "gdpval"
    ? parseGdpvalSteps(messages, callLog)
    : parseTb2Steps(messages, callLog);

  return {
    meta: {
      taskId: data.task_id || "",
      trajectoryId: data.trajectory_id || "",
      reachedFinish: data.reached_finish ?? null,
      finalReasoning: data.final_reasoning || "",
      finalAnswerPaths: parseFinalAnswerPaths(data.final_answer_paths),
      variant,
      stepCount: steps.length,
      model: data.trajectory_output?.model || null,
      score: data.trajectory_output?.score ?? null,
      usage: extractUsageSummary(usageMetrics),
    },
    context,
    steps,
  };
}

function parseFinalAnswerPaths(paths) {
  if (!paths) return [];
  if (Array.isArray(paths)) return paths.map(String).map((p) => p.trim()).filter(Boolean);
  return String(paths).split(",").map((p) => p.trim()).filter(Boolean);
}

function extractUsageSummary(usageMetrics) {
  const fields = [
    ["totalTokens", "total_tokens"],
    ["promptTokens", "prompt_tokens"],
    ["completionTokens", "completion_tokens"],
    ["reasoningTokens", "reasoning_tokens"],
    ["finalAnswerTokens", "final_answer_tokens"],
    ["deliverableFileTokens", "deliverable_file_tokens"],
    ["maxPromptTokens", "max_prompt_tokens"],
    ["cachedTokens", "cached_tokens"],
    ["cacheCreationTokens", "cache_creation_tokens"],
    ["toolCallsCount", "tool_calls_count"],
    ["compactionCount", "compaction_count"],
    ["filesCreatedCount", "files_created_count"],
    ["filesModifiedCount", "files_modified_count"],
    ["filesDeletedCount", "files_deleted_count"],
  ];

  const summary = {};
  for (const [key, field] of fields) {
    if (usageMetrics[field] != null) summary[key] = usageMetrics[field];
  }
  return summary;
}

function detectVariant(messages) {
  return messages.some((m) => m.role === "assistant" && m.tool_calls?.length)
    ? "gdpval"
    : "tb2";
}

function extractContext(messages) {
  const events = [];
  let hasSystem = false;
  let hasUser = false;

  for (const msg of messages) {
    if (msg.role === "system" && !hasSystem) {
      events.push({
        type: "other",
        label: msg.role,
        content: stringifyContent(msg.content),
      });
      hasSystem = true;
    } else if (msg.role === "user" && !hasUser) {
      const content = stringifyContent(msg.content);
      if (!isTurnReminder(content)) {
        events.push({
          type: "other",
          label: msg.role,
          content,
        });
        hasUser = true;
      }
    }
  }
  return events;
}

function isTurnReminder(text) {
  return /turns remaining to complete the task/i.test(text);
}

function parseTb2Steps(messages, callLog) {
  const steps = [];
  let pendingTool = null;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (msg.role !== "assistant" || !msg.step) continue;

    const stepNum = msg.step;
    const events = [];
    let subIndex = 0;

    events.push(makeEvent(stepNum, subIndex++, "step", `Starting step ${stepNum}`));

    subIndex = pushReasoningAndMessage(events, stepNum, subIndex, msg);

    const toolMsg = messages[i + 1]?.role === "tool" ? messages[i + 1] : null;
    if (toolMsg) {
      const parsed = parseTb2ToolContent(stringifyContent(toolMsg.content));
      if (parsed.warnings) {
        events.push(makeEvent(stepNum, subIndex++, "llm_retry_summary", parsed.warnings));
      }
      if (parsed.terminal) {
        const inputIdx = subIndex;
        const outputIdx = subIndex + 1;
        const command = extractTerminalCommand(parsed.terminal);
        events.push({
          ...makeEvent(stepNum, inputIdx, "tool_call", command || "Terminal interaction"),
          toolName: "terminal",
          input: command ? { command } : null,
          output: parsed.terminal,
          pairedIndex: `${stepNum}.${inputIdx}-${stepNum}.${outputIdx}`,
        });
        subIndex = outputIdx + 1;
      }
      pendingTool = null;
    }

    const tokens = callLog[stepNum - 1]?.total_tokens;
    steps.push({ step: stepNum, events, tokens });
  }

  return steps;
}

function parseGdpvalSteps(messages, callLog) {
  const steps = [];
  const toolByCallId = new Map();

  for (const msg of messages) {
    if (msg.role === "tool" && msg.tool_call_id) {
      toolByCallId.set(msg.tool_call_id, msg);
    }
  }

  for (const msg of messages) {
    if (msg.role !== "assistant" || !msg.step) continue;

    const stepNum = msg.step;
    const events = [];
    let subIndex = 0;

    events.push(makeEvent(stepNum, subIndex++, "step", `Starting step ${stepNum}`));

    subIndex = pushReasoningAndMessage(events, stepNum, subIndex, msg);

    const toolCalls = msg.tool_calls || [];
    for (const tc of toolCalls) {
      const fn = tc.function || {};
      const toolName = fn.name || "unknown_tool";
      let input = null;
      try {
        input = fn.arguments ? JSON.parse(fn.arguments) : null;
      } catch {
        input = fn.arguments || null;
      }

      const inputIdx = subIndex;
      const outputIdx = subIndex + 1;
      const toolMsg = toolByCallId.get(tc.id);
      const output = toolMsg ? formatGdpvalToolOutput(toolMsg) : null;

      events.push({
        ...makeEvent(stepNum, inputIdx, "tool_call", `Calling ${toolName}...`),
        toolName,
        input,
        output,
        pairedIndex: `${stepNum}.${inputIdx}-${stepNum}.${outputIdx}`,
      });
      subIndex = outputIdx + 1;
    }

    const tokens = callLog[stepNum - 1]?.total_tokens;
    steps.push({ step: stepNum, events, tokens });
  }

  return steps;
}

// Assistant messages can carry two distinct texts: `reasoning_content` (the
// model's internal chain-of-thought for this step) and `content` (the
// user/tool-facing message). Surface both when present so the reasoning
// isn't silently dropped in favor of a much shorter summary; when there's no
// separate reasoning_content, `content` is the only text and keeps the
// "reasoning" label as before.
function pushReasoningAndMessage(events, stepNum, subIndex, msg) {
  const reasoningContent = stringifyContent(msg.reasoning_content);
  if (reasoningContent.trim()) {
    events.push(makeEvent(stepNum, subIndex++, "reasoning", reasoningContent));
  }

  const content = stringifyContent(msg.content);
  if (content.trim()) {
    const type = reasoningContent.trim() ? "message" : "reasoning";
    events.push(makeEvent(stepNum, subIndex++, type, content));
  }

  return subIndex;
}

function makeEvent(step, subIndex, type, content) {
  return {
    step,
    subIndex,
    index: `${step}.${subIndex}`,
    type,
    content,
  };
}

function stringifyContent(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "object" ? part.text || JSON.stringify(part) : String(part)))
      .join("\n");
  }
  return JSON.stringify(content, null, 2);
}

function parseTb2ToolContent(text) {
  const warningsMarker = "Previous response had warnings:";
  const terminalMarker = "New Terminal Output:";

  let warnings = null;
  let terminal = null;

  if (text.includes(warningsMarker)) {
    const afterWarnings = text.split(warningsMarker)[1] || "";
    if (afterWarnings.includes(terminalMarker)) {
      warnings = afterWarnings.split(terminalMarker)[0].trim();
      terminal = afterWarnings.split(terminalMarker)[1]?.trim() || null;
    } else {
      warnings = afterWarnings.trim();
    }
  } else if (text.includes(terminalMarker)) {
    terminal = text.split(terminalMarker)[1]?.trim() || null;
  } else if (text.trim()) {
    terminal = text.trim();
  }

  return { warnings, terminal };
}

function extractTerminalCommand(terminal) {
  const lines = terminal.split("\n");
  for (const line of lines) {
    const match = line.match(/^root@[^#]+#\s*(.+)$/);
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }
  return null;
}

function formatGdpvalToolOutput(toolMsg) {
  const text = stringifyContent(toolMsg.content);
  const exitCode = extractXmlTag(text, "exit_code");
  const stdout = extractXmlTag(text, "stdout");
  const stderr = extractXmlTag(text, "stderr");

  if (exitCode !== null || stdout !== null || stderr !== null) {
    const parts = [];
    if (exitCode !== null) parts.push(`exit_code: ${exitCode}`);
    if (stdout) parts.push(stdout);
    if (stderr) parts.push(`stderr:\n${stderr}`);
    return parts.join("\n\n");
  }

  return text;
}

function extractXmlTag(text, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i");
  const match = text.match(re);
  return match ? match[1].trim() : null;
}
