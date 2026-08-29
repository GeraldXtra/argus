// eval/run.js
//
// Scores the stages that have already run and writes the comparison.
//
// This stage is entirely offline. It makes no API call, imports nothing from
// lib/llm.js, and never reruns a case. A case that failed during its own
// stage stays failed here and scores zero: rerunning it now would score a
// different run of the model than the one the results file records.
//
// Reads  results/baseline.json, results/agent.json (if present),
//        cases/<name>/answer.md
// Writes results/comparison.md, results/scores.json

import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseAnswer, scoreFindings } from './score.js';

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CASES_DIR = join(ROOT, 'cases');
const RESULTS_DIR = join(ROOT, 'results');
const COMPARISON_FILE = join(RESULTS_DIR, 'comparison.md');
const SCORES_FILE = join(RESULTS_DIR, 'scores.json');

/** The two stages, in the order they are reported. Only the baseline is required. */
const STAGES = [
  { key: 'baseline', title: 'Baseline', file: join(RESULTS_DIR, 'baseline.json'), relative: 'results/baseline.json', required: true },
  { key: 'agent', title: 'Agent', file: join(RESULTS_DIR, 'agent.json'), relative: 'results/agent.json', required: false }
];

/** Folders under cases/ that are scaffolding rather than an evaluation case. */
const SKIPPED_CASES = new Set(['01-example']);

/** The evaluation set is ten cases. Anything else is a warning, not a stop. */
const EXPECTED_CASE_COUNT = 10;

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** 8.5 stays 8.5, 10 stays 10. Scores are multiples of a half. */
function fmtScore(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function fmtDelta(value) {
  if (value === null) return '—';
  if (value === 0) return '0';
  return `${value > 0 ? '+' : '-'}${fmtScore(Math.abs(value))}`;
}

/** Markdown table cells: no raw pipes, no newlines, and never silently empty. */
function cell(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
  return text.length > 0 ? text : '—';
}

function table(headers, rows) {
  const lines = [
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`
  ];
  for (const row of rows) lines.push(`| ${row.map(cell).join(' | ')} |`);
  return lines;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

async function discoverCases() {
  const entries = await readdir(CASES_DIR, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !SKIPPED_CASES.has(e.name))
    .map((e) => e.name)
    .sort();
}

/** Reads and parses every cases/<name>/answer.md. An unreadable one is recorded, not thrown. */
async function loadExpected(caseNames) {
  const expectedByCase = new Map();
  for (const name of caseNames) {
    const file = join(CASES_DIR, name, 'answer.md');
    try {
      expectedByCase.set(name, { ok: true, expected: parseAnswer(await readFile(file, 'utf8')), error: null });
    } catch (err) {
      expectedByCase.set(name, { ok: false, expected: null, error: `could not read ${file}: ${err.message}` });
    }
  }
  return expectedByCase;
}

/** Loads one stage results file. A missing file is absent, not an error. */
async function loadStage(stage) {
  let text;
  try {
    text = await readFile(stage.file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { present: false, data: null, error: null };
    return { present: false, data: null, error: `could not read ${stage.relative}: ${err.message}` };
  }
  try {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.cases)) {
      return { present: false, data: null, error: `${stage.relative} has no cases array` };
    }
    return { present: true, data, error: null };
  } catch (err) {
    return { present: false, data: null, error: `${stage.relative} is not valid JSON: ${err.message}` };
  }
}

// ---------------------------------------------------------------------------
// Scoring one stage
// ---------------------------------------------------------------------------

function scoreStage(stageData, caseNames, expectedByCase) {
  const recordsByName = new Map();
  for (const record of stageData.cases) {
    if (record && typeof record.name === 'string') recordsByName.set(record.name, record);
  }

  const rows = [];
  for (const name of caseNames) {
    const entry = expectedByCase.get(name);
    const expected = entry?.expected ?? null;
    const record = recordsByName.get(name) ?? null;
    const status = record ? String(record.status ?? 'ok') : 'missing';

    const row = {
      name,
      status,
      expectedBug: expected ? expected.bug : '',
      expectedLine: expected ? expected.line : '',
      findingCount: Array.isArray(record?.findings) ? record.findings.length : 0,
      score: 0,
      falseAlarms: 0,
      falseAlarmBugs: [],
      matchedFindingBug: null,
      matchedFindingLine: null,
      reason: ''
    };

    if (!entry?.ok) {
      // The expected answer could not be read, so the case cannot be scored.
      row.reason = entry?.error ?? `no answer.md for ${name}`;
      rows.push(row);
      continue;
    }

    if (!record) {
      row.reason = 'this case is not present in the results file, so it scores 0';
      rows.push(row);
      continue;
    }

    // parse_failed and api_failed score 0 and keep their label. They are
    // never skipped and never rerun.
    if (status !== 'ok') {
      row.reason = `status ${status}: the stage produced no usable findings, so this case scores 0`;
      rows.push(row);
      continue;
    }

    // The scorer is handed the expected answer and the findings, and nothing
    // that identifies the stage or the case.
    const result = scoreFindings(expected, record.findings);
    row.score = result.score;
    row.falseAlarms = result.falseAlarms;
    row.falseAlarmBugs = result.falseAlarmBugs;
    row.matchedFindingBug = result.matchedFinding ? String(result.matchedFinding.bug ?? '') : null;
    row.matchedFindingLine = result.matchedFinding
      ? (result.matchedFinding.line ?? null)
      : null;
    row.reason = result.reason;
    rows.push(row);
  }

  const totalScore = Number(rows.reduce((sum, r) => sum + r.score, 0).toFixed(2));
  const totalFalseAlarms = rows.reduce((sum, r) => sum + r.falseAlarms, 0);
  return { cases: rows, totalScore, totalFalseAlarms };
}

// ---------------------------------------------------------------------------
// comparison.md
// ---------------------------------------------------------------------------

function stageSection(stage, loaded, scored, maxScore) {
  const lines = [`## ${stage.title}`, ''];

  if (!loaded.present) {
    lines.push(
      loaded.error
        ? `Not scored: ${loaded.error}`
        : `Not scored: \`${stage.relative}\` does not exist. This stage has not been run.`,
      ''
    );
    return lines;
  }

  const meta = [];
  if (loaded.data.model) meta.push(`model \`${loaded.data.model}\``);
  if (loaded.data.runTimestamp) meta.push(`run ${loaded.data.runTimestamp}`);
  meta.push(`source \`${stage.relative}\``);
  lines.push(meta.join(' · '), '');

  lines.push(
    ...table(
      ['Case', 'Expected bug', 'Expected line', 'Score', 'False alarms', 'Matched finding', 'Status'],
      scored.cases.map((r) => [
        r.name,
        r.expectedBug,
        r.expectedLine,
        fmtScore(r.score),
        String(r.falseAlarms),
        r.matchedFindingBug === null
          ? '—'
          : `${r.matchedFindingBug} (line ${r.matchedFindingLine ?? 'none'})`,
        r.status
      ])
    ),
    '',
    `**Total: ${fmtScore(scored.totalScore)} / ${maxScore}** · false alarms: ${scored.totalFalseAlarms}`,
    ''
  );

  const notable = scored.cases.filter((r) => r.status !== 'ok' || r.score < 1);
  if (notable.length > 0) {
    lines.push('Why each case scored what it did, for the ones that were not a clean 1.0:', '');
    for (const r of notable) lines.push(`- \`${r.name}\` — ${fmtScore(r.score)} — ${r.reason}`);
    lines.push('');
  }

  return lines;
}

function buildComparison(sections, summaryRows, caseCount, maxScore, agentPresent) {
  const lines = [
    '# Argus — baseline against agent',
    '',
    `Scored offline from the stage results already on disk. No API calls were made, ` +
    `and no case was rerun. ${caseCount} cases, one point each.`,
    ''
  ];

  if (!agentPresent) {
    lines.push(
      '> `results/agent.json` does not exist, so only the baseline is scored here. ' +
      'Run the agent stage and run this again to fill in the comparison.',
      ''
    );
  }

  lines.push(
    'Scoring: 1.0 when a finding matches the expected class and the expected line, ' +
    '0.5 when it matches the class but not the line, 0 otherwise. The single best ' +
    'match counts, so two findings naming the same class score once. False alarms ' +
    'are findings that did not match the expected class; they are counted and ' +
    'reported beside the score, never subtracted from it.',
    ''
  );

  lines.push(...sections);

  lines.push(
    '## Summary',
    '',
    ...table(['Stage', 'Score', 'False alarms'], summaryRows),
    ''
  );

  return `${lines.join('\n')}\n`;
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

async function main() {
  let caseNames;
  try {
    caseNames = await discoverCases();
  } catch (err) {
    console.error(`error: could not read ${CASES_DIR}: ${err.message}`);
    return 1;
  }

  if (caseNames.length === 0) {
    console.error(`error: no cases found in ${CASES_DIR}`);
    return 1;
  }

  console.log('Argus evaluation — offline scoring, no API calls\n');
  console.log(`Found ${caseNames.length} cases in cases/`);
  if (caseNames.length !== EXPECTED_CASE_COUNT) {
    console.warn(
      `WARNING: expected ${EXPECTED_CASE_COUNT} cases, found ${caseNames.length}. ` +
      'Continuing anyway, with the total scored out of the number found.'
    );
  }

  const maxScore = caseNames.length;
  const expectedByCase = await loadExpected(caseNames);
  for (const [name, entry] of expectedByCase) {
    if (!entry.ok) console.warn(`WARNING: ${name}: ${entry.error}`);
    else if (entry.expected.missingLabels.length > 0) {
      console.warn(`WARNING: ${name}: answer.md is missing ${entry.expected.missingLabels.join(', ')}`);
    }
  }

  const loadedStages = new Map();
  const scoredStages = new Map();

  for (const stage of STAGES) {
    const loaded = await loadStage(stage);
    loadedStages.set(stage.key, loaded);
    if (loaded.error) console.warn(`WARNING: ${loaded.error}`);
    if (loaded.present) {
      scoredStages.set(stage.key, scoreStage(loaded.data, caseNames, expectedByCase));
      console.log(`Loaded ${stage.relative} (${loaded.data.cases.length} cases)`);
    } else if (stage.required) {
      console.error(`error: ${stage.relative} is required and could not be read. Run the baseline stage first.`);
      return 1;
    } else {
      console.log(`${stage.relative} not found: scoring the baseline alone.`);
    }
  }

  // Per case on the terminal, then the totals.
  for (const stage of STAGES) {
    const scored = scoredStages.get(stage.key);
    if (!scored) continue;
    console.log(`\n${stage.title}`);
    const width = String(scored.cases.length).length;
    for (const [i, r] of scored.cases.entries()) {
      const position = `[${String(i + 1).padStart(width, ' ')}/${scored.cases.length}]`;
      console.log(
        `${position} ${r.name.padEnd(16, ' ')} ${fmtScore(r.score).padStart(3, ' ')}  ` +
        `${String(r.falseAlarms).padStart(2, ' ')} false alarms  ${r.status}`
      );
    }
  }

  const baseline = scoredStages.get('baseline');
  const agent = scoredStages.get('agent');

  const summaryRows = [];
  for (const stage of STAGES) {
    const scored = scoredStages.get(stage.key);
    summaryRows.push(
      scored
        ? [stage.title, `${fmtScore(scored.totalScore)} / ${maxScore}`, String(scored.totalFalseAlarms)]
        : [stage.title, 'not run', '—']
    );
  }
  const scoreChange = baseline && agent ? Number((agent.totalScore - baseline.totalScore).toFixed(2)) : null;
  const falseAlarmChange = baseline && agent ? agent.totalFalseAlarms - baseline.totalFalseAlarms : null;
  summaryRows.push(['Change', scoreChange === null ? '—' : fmtDelta(scoreChange), fmtDelta(falseAlarmChange)]);

  const sections = [];
  for (const stage of STAGES) {
    sections.push(
      ...stageSection(stage, loadedStages.get(stage.key), scoredStages.get(stage.key) ?? null, maxScore)
    );
  }

  const markdown = buildComparison(sections, summaryRows, caseNames.length, maxScore, Boolean(agent));

  const scores = {
    generatedAt: new Date().toISOString(),
    caseCount: caseNames.length,
    maxScore,
    cases: caseNames,
    stages: Object.fromEntries(
      STAGES.map((stage) => {
        const loaded = loadedStages.get(stage.key);
        const scored = scoredStages.get(stage.key);
        return [
          stage.key,
          scored
            ? {
              present: true,
              sourceFile: stage.relative,
              model: loaded.data.model ?? null,
              runTimestamp: loaded.data.runTimestamp ?? null,
              totalScore: scored.totalScore,
              maxScore,
              totalFalseAlarms: scored.totalFalseAlarms,
              cases: scored.cases
            }
            : { present: false, sourceFile: stage.relative, reason: loaded.error ?? 'file does not exist' }
        ];
      })
    ),
    change: { totalScore: scoreChange, totalFalseAlarms: falseAlarmChange }
  };

  try {
    await mkdir(RESULTS_DIR, { recursive: true });
    await writeFile(COMPARISON_FILE, markdown, 'utf8');
    await writeFile(SCORES_FILE, `${JSON.stringify(scores, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error(`error: could not write results: ${err.message}`);
    return 1;
  }

  console.log('');
  for (const stage of STAGES) {
    const scored = scoredStages.get(stage.key);
    console.log(
      scored
        ? `${stage.title.padEnd(9, ' ')} ${fmtScore(scored.totalScore)} / ${maxScore}   ` +
          `false alarms: ${scored.totalFalseAlarms}`
        : `${stage.title.padEnd(9, ' ')} not run`
    );
  }
  if (scoreChange !== null) {
    console.log(`Change    ${fmtDelta(scoreChange)} score   false alarms: ${fmtDelta(falseAlarmChange)}`);
  }
  console.log('False alarms are reported beside the score, never subtracted from it.');
  console.log(`\nWrote ${COMPARISON_FILE}`);
  console.log(`Wrote ${SCORES_FILE}`);

  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`error: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
