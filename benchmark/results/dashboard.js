const metricNames = {
  initialRender: "Initial",
  repeatedRender: "Re-render",
  continuousMove: "Move",
  focusedMove: "Focused",
  pageMove: "Page",
  selectionExtend: "Selection",
  boundaryJump: "Boundary",
  fileJump: "File jump",
  focusedFileJump: "Focused file jump",
};
const metricOrder = [
  "initialRender",
  "repeatedRender",
  "continuousMove",
  "focusedMove",
  "pageMove",
  "selectionExtend",
  "boundaryJump",
  "fileJump",
  "focusedFileJump",
];
const operationDescriptions = {
  initialRender: "Construct the review component and render its first frame.",
  repeatedRender: "Render another frame without changing review state.",
  continuousMove: "Alternate j and k, rendering after each move.",
  focusedMove: "Focus one file, then alternate j and k.",
  pageMove: "Alternate Page Down and Page Up.",
  selectionExtend: "Extend and shrink a range with J and K.",
  boundaryJump: "Alternate jumps to the end (G) and start (g).",
  fileJump: "Alternate next (]) and previous ([) file jumps.",
  focusedFileJump:
    "Focus one file, then alternate next (]) and previous ([) file jumps.",
};
const scenarioDescriptions = {
  small: "Small commit at the 20th percentile by changed lines",
  medium: "Typical commit at the 50th percentile by changed lines",
  large: "Large commit at the 90th percentile by changed lines",
  month: "Cumulative diff across the full one-month revision window",
};
const svgNamespace = "http://www.w3.org/2000/svg";

const $ = (selector) => document.querySelector(selector);
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const svgElement = (tag, attributes = {}, text) => {
  const node = document.createElementNS(svgNamespace, tag);
  Object.entries(attributes).forEach(([name, value]) =>
    node.setAttribute(name, String(value)),
  );
  if (text !== undefined) node.textContent = text;
  return node;
};
const formatMilliseconds = (value) =>
  value < 10 ? value.toFixed(2) : value.toFixed(1);
const formatBytes = (value) =>
  value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(2)} MB`
    : `${(value / 1_000).toFixed(1)} KB`;

let result;
let selectedBaseline;
let selectedMilestone;
let selectedScenario;
let comparisonScenarios = [];
let selectedMetrics = new Set(metricOrder);

function validate(data) {
  if (
    data?.schemaVersion !== 2 ||
    !Array.isArray(data.baseline?.scenarios) ||
    !Array.isArray(data.milestones) ||
    data.milestones.length === 0
  ) {
    throw new Error("Unsupported benchmark result");
  }
  return data;
}

function formatTimestamp(value) {
  return new Date(value).toLocaleString();
}

function buildComparisonScenarios() {
  return selectedBaseline.scenarios.map((baselineScenario) => {
    const milestoneScenario = selectedMilestone.scenarios.find(
      (scenario) => scenario.id === baselineScenario.id,
    );
    if (!milestoneScenario) throw new Error("Implementation scenario mismatch");
    const metrics = Object.fromEntries(
      Object.entries(baselineScenario.metrics).flatMap(
        ([name, baselineMetric]) => {
          const currentMetric = milestoneScenario.metrics[name];
          if (!currentMetric) return [];
          return [
            [
              name,
              {
                baselineMedianMs: baselineMetric.medianMs,
                currentMedianMs: currentMetric.medianMs,
                baselineP95Ms: baselineMetric.p95Ms,
                currentP95Ms: currentMetric.p95Ms,
                improvementPercent:
                  ((baselineMetric.medianMs - currentMetric.medianMs) /
                    baselineMetric.medianMs) *
                  100,
                speedup: baselineMetric.medianMs / currentMetric.medianMs,
                operationsPerSample: currentMetric.operationsPerSample,
              },
            ],
          ];
        },
      ),
    );
    return { id: baselineScenario.id, size: baselineScenario.size, metrics };
  });
}

function renderImplementationPickers() {
  const implementations = [result.baseline, ...result.milestones];
  const configure = (selector, selected, onSelect) => {
    const select = $(selector);
    select.replaceChildren();
    for (const implementation of implementations) {
      const option = element(
        "option",
        "",
        `${implementation.label} · ${new Date(implementation.sourceTimestamp).toLocaleDateString()}`,
      );
      option.value = implementation.id;
      option.selected = implementation.id === selected.id;
      select.append(option);
    }
    select.onchange = () => {
      const implementation = implementations.find(
        (entry) => entry.id === select.value,
      );
      if (implementation) onSelect(implementation);
    };
  };
  configure("#baseline", selectedBaseline, selectBaseline);
  configure("#milestone", selectedMilestone, selectMilestone);
  $("#baseline-time").textContent = formatTimestamp(
    selectedBaseline.sourceTimestamp,
  );
  $("#milestone-time").textContent = formatTimestamp(
    selectedMilestone.sourceTimestamp,
  );
}

function renderScenarioButtons() {
  const navigation = $("#scenarios");
  navigation.replaceChildren();
  for (const scenario of comparisonScenarios) {
    const button = element("button", "scenario-button");
    button.type = "button";
    button.dataset.scenario = scenario.id;
    button.setAttribute(
      "aria-pressed",
      String(scenario.id === selectedScenario.id),
    );
    if (scenario.id === selectedScenario.id) button.classList.add("active");
    button.append(
      element("span", "", scenario.id),
      element(
        "small",
        "",
        `${scenario.size.reviewLines.toLocaleString()} lines · ${scenario.size.files} files`,
      ),
    );
    button.addEventListener("click", () => selectScenario(scenario));
    navigation.append(button);
  }
}

function renderOperationGuide() {
  const guide = $("#operation-guide");
  guide.replaceChildren();
  for (const name of metricOrder) {
    const explanation = element("article", "operation-explanation");
    explanation.append(
      element("strong", "", metricNames[name]),
      element("p", "", operationDescriptions[name]),
    );
    guide.append(explanation);
  }
}

function renderOperationFilters() {
  const filters = $("#operation-filters");
  filters.replaceChildren();
  for (const name of metricOrder) {
    if (!comparisonScenarios.some((scenario) => scenario.metrics[name]))
      continue;
    const label = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.checked = selectedMetrics.has(name);
    input.addEventListener("change", () => {
      if (!input.checked && selectedMetrics.size === 1) {
        input.checked = true;
        return;
      }
      if (input.checked) selectedMetrics.add(name);
      else selectedMetrics.delete(name);
      renderChart(selectedScenario);
    });
    label.append(input, element("span", "", metricNames[name]));
    filters.append(label);
  }
}

function renderChart(scenario) {
  const { chart, width, height } = initializeChart(scenario);
  const metrics = getSelectedChartMetrics(scenario);
  const layout = buildChartLayout(metrics, width, height);

  renderMillisecondsAxis(chart, layout);
  renderSpeedupAxis(chart, layout);
  renderAxisTitles(chart, layout);
  const speedupPoints = renderMetricGroups(chart, metrics, layout, height);
  renderSpeedupOverlay(chart, speedupPoints, layout);
}

function initializeChart(scenario) {
  const chart = $("#chart");
  chart.replaceChildren(
    svgElement(
      "title",
      { id: "chart-title" },
      `${scenario.id} benchmark comparison`,
    ),
    svgElement(
      "desc",
      { id: "chart-description" },
      "Grouped baseline and comparison bars with a speedup line overlay.",
    ),
  );
  const viewBox = chart.getAttribute("viewBox").split(/\s+/).map(Number);
  const initialWidth = viewBox[2];
  const height = viewBox[3];
  if (!initialWidth || !height) throw new Error("Invalid chart viewBox");
  const width = Math.max(
    800,
    Math.round(chart.parentElement?.clientWidth || initialWidth),
  );
  chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
  chart.style.height = `${height}px`;
  return { chart, width, height };
}

function getSelectedChartMetrics(scenario) {
  return metricOrder
    .filter((name) => selectedMetrics.has(name))
    .map((name) => ({ name, value: scenario.metrics[name] }))
    .filter((entry) => entry.value);
}

function niceMaximum(value) {
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const factor =
    normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return factor * magnitude;
}

function buildChartLayout(metrics, width, height) {
  const values = metrics.flatMap(({ value }) => [
    value.baselineMedianMs,
    value.currentMedianMs,
  ]);
  const maxMilliseconds = niceMaximum(Math.max(...values));
  const observedMaxSpeedup = Math.max(
    1,
    ...metrics.map(({ value }) => value.speedup),
  );
  const maxSpeedup =
    observedMaxSpeedup <= 1.25 ? 1.25 : niceMaximum(observedMaxSpeedup);
  const left = 72;
  const right = 72;
  const top = 42;
  const bottom = 75;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const baselineY = top + plotHeight;
  return {
    width,
    left,
    right,
    top,
    plotWidth,
    plotHeight,
    baselineY,
    maxMilliseconds,
    maxSpeedup,
    yMilliseconds: (value) =>
      baselineY - (value / maxMilliseconds) * plotHeight,
    ySpeedup: (value) => baselineY - (value / maxSpeedup) * plotHeight,
  };
}

function renderMillisecondsAxis(chart, layout) {
  for (let index = 0; index <= 5; index++) {
    const value = (layout.maxMilliseconds / 5) * index;
    const tickY = layout.yMilliseconds(value);
    chart.append(
      svgElement("line", {
        class: "grid",
        x1: layout.left,
        x2: layout.width - layout.right,
        y1: tickY,
        y2: tickY,
      }),
      svgElement(
        "text",
        {
          class: "axis-label",
          x: layout.left - 10,
          y: tickY + 4,
          "text-anchor": "end",
        },
        formatMilliseconds(value),
      ),
    );
  }
}

function renderSpeedupAxis(chart, layout) {
  for (let index = 0; index <= 4; index++) {
    const value = (layout.maxSpeedup / 4) * index;
    chart.append(
      svgElement(
        "text",
        {
          class: "speedup-axis",
          x: layout.width - layout.right + 10,
          y: layout.ySpeedup(value) + 4,
        },
        `${Number(value.toFixed(1))}×`,
      ),
    );
  }
}

function renderAxisTitles(chart, layout) {
  chart.append(
    svgElement(
      "text",
      { class: "axis-label", x: 14, y: layout.top - 18 },
      "ms / operation",
    ),
    svgElement(
      "text",
      {
        class: "speedup-axis",
        x: layout.width - layout.right + 10,
        y: layout.top - 18,
      },
      "speedup",
    ),
  );
}

function renderMetricGroups(chart, metrics, layout, height) {
  const groupWidth = layout.plotWidth / metrics.length;
  const barWidth = Math.min(34, groupWidth * 0.27);
  return metrics.map(({ name, value }, index) => {
    const center = layout.left + groupWidth * (index + 0.5);
    renderMetricBars(chart, name, value, center, barWidth, layout);
    chart.append(
      svgElement(
        "text",
        {
          class: "operation-label",
          x: center,
          y: height - 40,
          "text-anchor": "middle",
        },
        metricNames[name],
      ),
    );
    return {
      x: center,
      y: layout.ySpeedup(value.speedup),
      value: value.speedup,
    };
  });
}

function renderMetricBars(chart, name, value, center, barWidth, layout) {
  const bars = [
    { kind: "main", value: value.baselineMedianMs, x: center - barWidth - 2 },
    { kind: "branch", value: value.currentMedianMs, x: center + 2 },
  ];
  for (const bar of bars) {
    const topY = layout.yMilliseconds(bar.value);
    const rectangle = svgElement("rect", {
      class: `${bar.kind}-bar`,
      x: bar.x,
      y: topY,
      width: barWidth,
      height: Math.max(1, layout.baselineY - topY),
      rx: 2,
    });
    rectangle.append(
      svgElement(
        "title",
        {},
        `${bar.kind === "main" ? selectedBaseline.label : selectedMilestone.label} · ${metricNames[name]} · ${formatMilliseconds(bar.value)} ms`,
      ),
    );
    chart.append(
      rectangle,
      svgElement(
        "text",
        {
          class: "value-label",
          x: bar.x + barWidth / 2,
          y: Math.max(layout.top + 10, topY - 6),
          "text-anchor": "middle",
        },
        formatMilliseconds(bar.value),
      ),
    );
  }
}

function renderSpeedupOverlay(chart, speedupPoints, layout) {
  chart.append(
    svgElement("polyline", {
      class: "speedup-line",
      points: speedupPoints.map((point) => `${point.x},${point.y}`).join(" "),
    }),
  );
  for (const point of speedupPoints) renderSpeedupPoint(chart, point, layout);

  const parityY = layout.ySpeedup(1);
  chart.append(
    svgElement("line", {
      class: "speedup-reference",
      x1: layout.left,
      x2: layout.width - layout.right,
      y1: parityY,
      y2: parityY,
    }),
    svgElement(
      "text",
      {
        class: "speedup-reference-label",
        x: layout.left + 6,
        y: parityY - 6,
        "text-anchor": "start",
      },
      "1× parity",
    ),
  );
}

function renderSpeedupPoint(chart, point, layout) {
  chart.append(
    svgElement("circle", {
      class: "speedup-point",
      cx: point.x,
      cy: point.y,
      r: 4,
    }),
    svgElement(
      "text",
      {
        class: "speedup-label",
        x: point.x,
        y: Math.max(layout.top + 12, point.y - 10),
        "text-anchor": "middle",
      },
      `${point.value.toFixed(2)}×`,
    ),
  );
}

function updateComparison() {
  const selectedScenarioId = selectedScenario?.id ?? "large";
  comparisonScenarios = buildComparisonScenarios();
  const availableMetrics = new Set(
    metricOrder.filter((name) =>
      comparisonScenarios.some((scenario) => scenario.metrics[name]),
    ),
  );
  selectedMetrics = new Set(
    [...selectedMetrics].filter((name) => availableMetrics.has(name)),
  );
  if (selectedMetrics.size === 0) selectedMetrics = availableMetrics;
  renderImplementationPickers();
  renderOperationFilters();
  const scenario =
    comparisonScenarios.find((entry) => entry.id === selectedScenarioId) ??
    comparisonScenarios[0];
  selectScenario(scenario);
}

function selectBaseline(implementation) {
  selectedBaseline = implementation;
  updateComparison();
}

function selectMilestone(implementation) {
  selectedMilestone = implementation;
  updateComparison();
}

function selectScenario(scenario) {
  selectedScenario = scenario;
  renderScenarioButtons();
  $("#scenario-title").textContent =
    `${scenario.id[0].toUpperCase()}${scenario.id.slice(1)} sample`;
  $("#scenario-detail").textContent =
    `${scenarioDescriptions[scenario.id]} · ` +
    `${scenario.size.reviewLines.toLocaleString()} review lines · ` +
    `${scenario.size.changedLines.toLocaleString()} changed lines · ` +
    `${scenario.size.files} files · ${formatBytes(scenario.size.diffBytes)}`;
  renderChart(scenario);
}

function render(data) {
  result = validate(data);
  $("#status").className = "status ready";
  renderOperationGuide();
  selectedMetrics = new Set(metricOrder);
  selectedBaseline = result.baseline;
  selectedMilestone = result.milestones.at(-1);
  updateComparison();
  const environment = result.environment;
  $("#environment").textContent =
    `${environment.node} · ${environment.platform}/${environment.arch} · ` +
    `${environment.samples} samples · ${environment.warmups} warmups · ` +
    `benchmarked ${new Date(result.generatedAt).toLocaleString()}`;
}

function showError() {
  const status = $("#status");
  status.className = "status error";
  status.textContent =
    "Could not fetch latest.json. Serve this directory over HTTP or load the JSON file below.";
}

const dataUrl =
  new URLSearchParams(location.search).get("data") || "./latest.json";
fetch(dataUrl, { cache: "no-store" })
  .then((response) => {
    if (!response.ok) throw new Error("Result unavailable");
    return response.json();
  })
  .then(render)
  .catch(showError);

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (selectedScenario) renderChart(selectedScenario);
  }, 50);
});

$("#file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    render(JSON.parse(await file.text()));
  } catch {
    showError();
  }
});
