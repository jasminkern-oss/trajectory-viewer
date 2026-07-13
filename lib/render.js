/**
 * Render normalized trajectory event tree into DOM.
 */

const TYPE_CONFIG = {
  step: { label: "step", icon: "▣" },
  reasoning: { label: "reasoning", icon: "◈" },
  message: { label: "message", icon: "✎" },
  tool_call: { label: "tool_call", icon: "⚙" },
  configure: { label: "configure", icon: "◎" },
  other: { label: "other", icon: "○" },
  llm_retry_summary: { label: "llm_retry_summary", icon: "↻" },
};

const TRUNCATE_LINES = 20;

export function renderTrajectory(tree, container) {
  container.innerHTML = "";

  const header = renderMetaHeader(tree.meta);
  container.appendChild(header);

  const finalAnswer = renderFinalAnswerSection(tree.meta);
  if (finalAnswer) container.appendChild(finalAnswer);

  const usage = renderUsageSection(tree.meta.usage);
  if (usage) container.appendChild(usage);

  if (tree.context.length) {
    container.appendChild(renderContextSection(tree.context));
  }

  const stepsEl = document.createElement("div");
  stepsEl.className = "steps-container";
  stepsEl.id = "steps-container";

  for (const step of tree.steps) {
    stepsEl.appendChild(renderStep(step));
  }

  container.appendChild(stepsEl);
}

function renderMetaHeader(meta) {
  const el = document.createElement("div");
  el.className = "meta-header";
  el.innerHTML = `
    <div class="meta-chips">
      ${meta.taskId ? `<span class="chip" title="${escapeAttr(meta.taskId)}">task: ${truncate(meta.taskId, 24)}</span>` : ""}
      ${meta.trajectoryId ? `<span class="chip muted" title="${escapeAttr(meta.trajectoryId)}">traj: ${truncate(meta.trajectoryId, 20)}</span>` : ""}
      <span class="chip ${meta.reachedFinish ? "success" : "fail"}">${meta.reachedFinish ? "reached finish" : "did not finish"}</span>
      <span class="chip">${meta.stepCount} steps</span>
      <span class="chip variant">${meta.variant}</span>
      ${meta.model ? `<span class="chip muted">${escapeHtml(meta.model)}</span>` : ""}
      ${meta.score != null ? `<span class="chip">score: ${meta.score}</span>` : ""}
    </div>
  `;
  return el;
}

function renderFinalAnswerSection(meta) {
  if (!meta.finalReasoning && !meta.finalAnswerPaths?.length) return null;

  const details = document.createElement("details");
  details.className = "final-answer-section";
  details.id = "final-answer-section";
  details.open = true;

  const summary = document.createElement("summary");
  summary.innerHTML = `<span class="chevron">›</span> Final Answer`;
  details.appendChild(summary);

  const body = document.createElement("div");
  body.className = "final-answer-body";
  body.dataset.searchText = `final answer ${meta.finalReasoning} ${meta.finalAnswerPaths?.join(" ") || ""}`.toLowerCase();

  if (meta.finalReasoning) {
    const content = document.createElement("div");
    content.className = "event-content";
    content.innerHTML = renderTruncatableText(meta.finalReasoning);
    body.appendChild(content);
  }

  if (meta.finalAnswerPaths?.length) {
    const pathsEl = document.createElement("div");
    pathsEl.className = "final-answer-paths";
    pathsEl.innerHTML = `<div class="final-answer-paths-label">Deliverable files</div>` +
      meta.finalAnswerPaths.map((p) => `<div class="final-answer-path">${escapeHtml(p)}</div>`).join("");
    body.appendChild(pathsEl);
  }

  details.appendChild(body);
  return details;
}

function renderUsageSection(usage) {
  if (!usage || !Object.keys(usage).length) return null;

  const LABELS = {
    totalTokens: "Total tokens",
    promptTokens: "Prompt tokens",
    completionTokens: "Completion tokens",
    reasoningTokens: "Reasoning tokens",
    finalAnswerTokens: "Final answer tokens",
    deliverableFileTokens: "Deliverable file tokens",
    maxPromptTokens: "Max prompt tokens",
    cachedTokens: "Cached tokens",
    cacheCreationTokens: "Cache creation tokens",
    toolCallsCount: "Tool calls",
    compactionCount: "Compactions",
    filesCreatedCount: "Files created",
    filesModifiedCount: "Files modified",
    filesDeletedCount: "Files deleted",
  };

  const details = document.createElement("details");
  details.className = "usage-section";
  details.id = "usage-section";

  const summary = document.createElement("summary");
  summary.innerHTML = `<span class="chevron">›</span> Usage Metrics`;
  details.appendChild(summary);

  const body = document.createElement("div");
  body.className = "usage-grid";
  body.innerHTML = Object.entries(usage)
    .filter(([key]) => LABELS[key])
    .map(([key, value]) => `
      <div class="usage-item">
        <div class="usage-value">${Number(value).toLocaleString()}</div>
        <div class="usage-label">${LABELS[key]}</div>
      </div>
    `)
    .join("");

  details.appendChild(body);
  return details;
}

function renderContextSection(contextEvents) {
  const details = document.createElement("details");
  details.className = "context-section";
  details.id = "context-section";

  const summary = document.createElement("summary");
  summary.textContent = `Context (${contextEvents.length} messages)`;
  details.appendChild(summary);

  const body = document.createElement("div");
  body.className = "context-body";

  for (const evt of contextEvents) {
    const row = document.createElement("div");
    row.className = "context-row";
    row.dataset.searchText = `${evt.label} ${evt.content}`.toLowerCase();
    row.innerHTML = `
      <span class="pill pill-other">${escapeHtml(evt.label)}</span>
      <div class="context-content">${renderTruncatableText(evt.content)}</div>
    `;
    body.appendChild(row);
  }

  details.appendChild(body);
  return details;
}

function renderStep(step) {
  const details = document.createElement("details");
  details.className = "step-block";
  details.dataset.step = step.step;
  details.open = step.step <= 2;

  const summary = document.createElement("summary");
  summary.className = "step-summary";

  const tokenBadge = step.tokens ? `<span class="token-badge">${formatTokens(step.tokens)}</span>` : "";
  summary.innerHTML = `
    <span class="chevron">›</span>
    <span class="step-title">Step ${step.step}</span>
    <span class="step-meta">${tokenBadge}</span>
  `;
  details.appendChild(summary);

  const body = document.createElement("div");
  body.className = "step-body";

  for (const evt of step.events) {
    body.appendChild(renderEvent(evt, step.events));
  }

  details.appendChild(body);
  return details;
}

function renderEvent(evt, allEvents) {
  const row = document.createElement("details");
  row.className = `event-row event-${evt.type}`;
  row.open = true;

  const cfg = TYPE_CONFIG[evt.type] || TYPE_CONFIG.other;
  const indexLabel = evt.pairedIndex || evt.index;
  const searchParts = [evt.type, evt.content, evt.toolName, JSON.stringify(evt.input || ""), evt.output || ""];
  row.dataset.searchText = searchParts.join(" ").toLowerCase();

  const summary = document.createElement("summary");
  summary.className = "event-summary";
  summary.innerHTML = `
    <span class="event-index">${escapeHtml(indexLabel)}</span>
    <span class="pill pill-${evt.type}">${cfg.icon} ${cfg.label}</span>
    <span class="event-title">${escapeHtml(getEventTitle(evt))}</span>
    <button type="button" class="copy-btn" title="Copy" data-copy-summary="${escapeAttr(getEventTitle(evt))}">⧉</button>
  `;
  row.appendChild(summary);

  const body = document.createElement("div");
  body.className = "event-body";

  if (evt.type === "tool_call" && (evt.input != null || evt.output != null)) {
    if (evt.toolName) {
      const nameEl = document.createElement("div");
      nameEl.className = "tool-name";
      nameEl.textContent = evt.toolName;
      body.appendChild(nameEl);
    }
    if (evt.input != null) {
      body.appendChild(renderCodeBlock("Input", formatJson(evt.input), "input-block"));
    }
    if (evt.output != null) {
      body.appendChild(renderCodeBlock("Output", evt.output, "output-block"));
    }
  } else if (evt.content) {
    const content = document.createElement("div");
    content.className = "event-content";
    content.innerHTML = renderTruncatableText(evt.content);
    body.appendChild(content);
  }

  row.appendChild(body);

  summary.querySelector(".copy-btn")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    copyText(getEventCopyText(evt));
  });

  return row;
}

function renderCodeBlock(label, text, className) {
  const wrap = document.createElement("div");
  wrap.className = `code-block-wrap ${className}`;

  const header = document.createElement("div");
  header.className = "code-block-header";
  header.innerHTML = `
    <span>${escapeHtml(label)}</span>
    <button type="button" class="copy-btn" title="Copy">⧉</button>
  `;
  wrap.appendChild(header);

  const pre = document.createElement("pre");
  pre.className = "code-block";
  pre.innerHTML = renderTruncatableText(text);
  wrap.appendChild(pre);

  header.querySelector(".copy-btn").addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    copyText(text);
  });

  return wrap;
}

function renderTruncatableText(text) {
  const lines = escapeHtml(text).split("\n");
  if (lines.length <= TRUNCATE_LINES) {
    return lines.join("\n");
  }

  const visible = lines.slice(0, TRUNCATE_LINES).join("\n");
  const hidden = lines.slice(TRUNCATE_LINES).join("\n");
  const hiddenCount = lines.length - TRUNCATE_LINES;

  return `${visible}
<span class="truncated-hidden" style="display:none">${hidden}</span>
<button type="button" class="show-more-btn">Show ${hiddenCount} more lines</button>`;
}

function getEventTitle(evt) {
  if (evt.type === "tool_call" && evt.toolName) {
    return evt.toolName;
  }
  if (evt.type === "step") return evt.content;
  if (evt.type === "reasoning" || evt.type === "message") {
    const fallback = evt.type === "message" ? "Message" : "Reasoning";
    const first = evt.content.split("\n").find((l) => l.trim()) || fallback;
    return truncate(first.replace(/^Analysis:\s*/i, ""), 80);
  }
  if (evt.type === "llm_retry_summary") return "Previous response had warnings";
  return truncate(evt.content, 80);
}

function getEventCopyText(evt) {
  if (evt.type === "tool_call") {
    const parts = [];
    if (evt.input != null) parts.push("Input:\n" + formatJson(evt.input));
    if (evt.output != null) parts.push("Output:\n" + evt.output);
    return parts.join("\n\n") || evt.content;
  }
  return evt.content || "";
}

export function setupExpandCollapse(container) {
  return {
    expandAll() {
      container.querySelectorAll("details").forEach((d) => { d.open = true; });
    },
    collapseAll() {
      container.querySelectorAll(".step-block").forEach((d) => { d.open = false; });
      container.querySelectorAll(".event-row").forEach((d) => { d.open = false; });
      const ctx = container.querySelector("#context-section");
      if (ctx) ctx.open = false;
      const finalAnswer = container.querySelector("#final-answer-section");
      if (finalAnswer) finalAnswer.open = false;
      const usage = container.querySelector("#usage-section");
      if (usage) usage.open = false;
    },
  };
}

export function setupSearch(container, query) {
  const q = query.trim().toLowerCase();
  const rows = container.querySelectorAll("[data-search-text]");
  const steps = container.querySelectorAll(".step-block");

  if (!q) {
    rows.forEach((r) => { r.style.display = ""; });
    steps.forEach((s) => { s.style.display = ""; });
    container.querySelectorAll(".truncated-hidden").forEach(() => {});
    return;
  }

  steps.forEach((step) => {
    let anyVisible = false;
    const stepRows = step.querySelectorAll("[data-search-text]");
    stepRows.forEach((row) => {
      const match = row.dataset.searchText.includes(q);
      row.style.display = match ? "" : "none";
      if (match) anyVisible = true;
    });
    step.style.display = anyVisible ? "" : "none";
    if (anyVisible) step.open = true;
  });

  const ctx = container.querySelector("#context-section");
  if (ctx) {
    let anyVisible = false;
    ctx.querySelectorAll("[data-search-text]").forEach((row) => {
      const match = row.dataset.searchText.includes(q);
      row.style.display = match ? "" : "none";
      if (match) anyVisible = true;
    });
    if (anyVisible) ctx.open = true;
  }
}

export function setupShowMore(container) {
  container.addEventListener("click", (e) => {
    const btn = e.target.closest(".show-more-btn");
    if (!btn) return;
    e.preventDefault();
    const hidden = btn.previousElementSibling;
    if (hidden?.classList.contains("truncated-hidden")) {
      hidden.style.display = "";
      btn.remove();
    }
  });
}

function formatJson(value) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function formatTokens(n) {
  return `${Number(n).toLocaleString()}t`;
}

function truncate(str, len) {
  if (!str || str.length <= len) return str;
  return str.slice(0, len) + "…";
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, "&#39;");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}
