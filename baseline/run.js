// baseline/run.js
//
// The deliberately weak baseline: one API call per case, one plain
// instruction, no tools, no verification, no second pass.
//
// It reads cases/<name>/contract.sol and nothing else. It never reads
// answer.md, because a baseline that has seen the expected answer makes the
// comparison against the agent worthless.

import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

import { complete, getApiKey, MODEL, TEMPERATURE, MAX_TOKENS } from '../lib/llm.js';

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CASES_DIR = join(ROOT, 'cases');
const RESULTS_DIR = join(ROOT, 'results');
const TRAJECTORIES_DIR = join(ROOT, 'trajectories');
const CACHE_DIR = join(ROOT, '.cache');
const RESULTS_FILE = join(RESULTS_DIR, 'baseline.json');

/** Folders under cases/ that are scaffolding rather than an evaluation case. */
const SKIPPED_CASES = new Set(['01-example']);

/** The evaluation set is ten cases. Anything else is a warning, not a stop. */
const EXPECTED_CASE_COUNT = 10;

// ---------------------------------------------------------------------------
// The prompt
//
// This exact instruction, a blank line, then the full contract source.
// No system instruction, no examples, no response schema, no JSON mode.
// Keeping it this bare is a hard requirement, not a placeholder.
// ---------------------------------------------------------------------------

const INSTRUCTION =
  'Review this Solidity contract for security vulnerabilities. For each one, ' +
  'give the vulnerability name, the line number, and the severity. Reply as a ' +
  'JSON array of objects with keys: bug, line, severity. If there are no ' +
  'vulnerabilities, reply with an empty array.';

function buildPrompt(contractSource) {
  return `${INSTRUCTION}\n\n${contractSource}`;
}

// ---------------------------------------------------------------------------
// Cache
//
// Keyed on the case name, the MODEL constant and a hash of the prompt sent,
// so a crash or a power cut resumes, while changing the model or the prompt
// misses the cache rather than serving a stale answer. Temperature and the
// token ceiling are folded into the hash for the same reason.
// ---------------------------------------------------------------------------

function cachePathFor(caseName, prompt) {
  const digest = createHash('sha256')
    .update(`${MODEL}\n${TEMPERATURE}\n${MAX_TOKENS}\n${prompt}`)
    .digest('hex')
    .slice(0, 16);
  return join(CACHE_DIR, `baseline-${caseName}-${digest}.json`);
}

async function readCache(file) {
  try {
    const entry = JSON.parse(await readFile(file, 'utf8'));
    const usable =
      typeof entry.text === 'string' &&
      typeof entry.promptTokens === 'number' &&
      typeof entry.outputTokens === 'number';
    return usable ? entry : null;
  } catch {
    return null; // absent or unreadable cache is simply a miss
  }
}

async function writeCache(file, caseName, reply, elapsedSeconds) {
  const entry = {
    case: caseName,
    model: MODEL,
    temperature: TEMPERATURE,
    maxTokens: MAX_TOKENS,
    cachedAt: new Date().toISOString(),
    elapsedSeconds,
    text: reply.text,
    promptTokens: reply.promptTokens,
    outputTokens: reply.outputTokens
  };
  await writeFile(file, `${JSON.stringify(entry, null, 2)}\n`, 'utf8');
}

// ---------------------------------------------------------------------------
// Reply handling
// ---------------------------------------------------------------------------

/**
 * Strips a surrounding markdown code fence, including a ```json opener.
 * Gemini commonly wraps JSON in a fence and an unstripped fence fails
 * every case.
 */
function stripCodeFence(text) {
  let trimmed = String(text).trim();
  if (!trimmed.startsWith('```')) return trimmed;
  trimmed = trimmed.replace(/^```[ \t]*[A-Za-z0-9_+-]*[ \t]*\r?\n?/, '');
  trimmed = trimmed.replace(/\r?\n?```[ \t]*$/, '');
  return trimmed.trim();
}

/**
 * Parses the reply into findings. Findings are stored exactly as returned:
 * nothing is normalised, deduplicated, renamed or reordered.
 */
function parseFindings(rawReply) {
  const stripped = stripCodeFence(rawReply);
  let parsed;
  try {
    parsed = JSON.parse(stripped);
  } catch (err) {
    return { ok: false, findings: [], error: `reply was not valid JSON after fence stripping: ${err.message}` };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, findings: [], error: `reply parsed as ${typeof parsed}, expected a JSON array` };
  }
  return { ok: true, findings: parsed, error: null };
}

// ---------------------------------------------------------------------------
// Trajectory
// ---------------------------------------------------------------------------

/**
 * Four backtick fences, because the contract source and the model reply can
 * both contain three backtick fences of their own.
 */
function trajectoryMarkdown(record, prompt) {
  const lines = [
    `# baseline — ${record.name}`,
    '',
    `- model: \`${MODEL}\``,
    `- temperature: ${TEMPERATURE}`,
    `- max output tokens: ${MAX_TOKENS}`,
    `- source: ${record.source}`,
    `- status: ${record.status}`,
    `- elapsed: ${record.elapsedSeconds.toFixed(2)} s`,
    `- prompt tokens: ${record.promptTokens}`,
    `- output tokens: ${record.outputTokens}`,
    `- findings: ${record.findings.length}`,
    ''
  ];
  if (record.error) {
    lines.push(`- error: ${record.error}`, '');
  }
  lines.push(
    '## Prompt sent',
    '',
    '````text',
    prompt,
    '````',
    '',
    '## Reply received',
    '',
    '````text',
    record.rawReply === null ? '(no reply: the call did not return)' : record.rawReply,
    '````',
    ''
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

async function discoverCases() {
  const entries = await readdir(CASES_DIR, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !SKIPPED_CASES.has(e.name))
    .map((e) => e.name)
    .sort();
}

async function runCase(caseName) {
  // contract.sol only. answer.md is never opened anywhere in this file.
  const contractPath = join(CASES_DIR, caseName, 'contract.sol');

  const record = {
    name: caseName,
    status: 'ok',
    source: 'api',
    findings: [],
    rawReply: null,
    elapsedSeconds: 0,
    promptTokens: 0,
    outputTokens: 0,
    error: null
  };

  let contractSource;
  try {
    contractSource = await readFile(contractPath, 'utf8');
  } catch (err) {
    record.status = 'api_failed';
    record.error = `could not read ${contractPath}: ${err.message}`;
    return { record, prompt: '(contract.sol could not be read, so no prompt was built)' };
  }

  const prompt = buildPrompt(contractSource);
  const cacheFile = cachePathFor(caseName, prompt);

  const cached = await readCache(cacheFile);
  if (cached) {
    record.source = 'cache';
    record.rawReply = cached.text;
    record.promptTokens = cached.promptTokens;
    record.outputTokens = cached.outputTokens;
    record.elapsedSeconds = typeof cached.elapsedSeconds === 'number' ? cached.elapsedSeconds : 0;
  } else {
    const startedAt = performance.now();
    let reply;
    try {
      reply = await complete(prompt);
    } catch (err) {
      record.status = 'api_failed';
      record.elapsedSeconds = (performance.now() - startedAt) / 1000;
      record.error = err.message;
      return { record, prompt };
    }
    record.elapsedSeconds = (performance.now() - startedAt) / 1000;
    record.rawReply = reply.text;
    record.promptTokens = reply.promptTokens;
    record.outputTokens = reply.outputTokens;

    try {
      await writeCache(cacheFile, caseName, reply, record.elapsedSeconds);
    } catch (err) {
      // A failed cache write costs a repeat call next run. It is not a result.
      console.error(`  warning: could not write cache for ${caseName}: ${err.message}`);
    }
  }

  const parsed = parseFindings(record.rawReply);
  if (parsed.ok) {
    record.findings = parsed.findings;
  } else {
    record.status = 'parse_failed';
    record.error = parsed.error;
  }

  return { record, prompt };
}

function reportLine(index, total, record) {
  const position = `[${String(index).padStart(String(total).length, ' ')}/${total}]`;
  const name = record.name.padEnd(16, ' ');
  const source = record.source.padEnd(5, ' ');
  const elapsed = `${record.elapsedSeconds.toFixed(2)}s`.padStart(7, ' ');
  const findings = `${record.findings.length} findings`;
  const suffix = record.status === 'ok' ? '' : `  ${record.status}`;
  return `${position} ${name} ${source} ${elapsed}  ${findings}${suffix}`;
}

async function main() {
  // The key is read from the environment only, and never printed or written.
  try {
    getApiKey();
  } catch (err) {
    console.error(`error: ${err.message}`);
    return 1;
  }

  let caseNames;
  try {
    caseNames = await discoverCases();
  } catch (err) {
    console.error(`error: could not read ${CASES_DIR}: ${err.message}`);
    return 1;
  }

  console.log(`Found ${caseNames.length} cases in cases/`);
  if (caseNames.length !== EXPECTED_CASE_COUNT) {
    console.warn(
      `WARNING: expected ${EXPECTED_CASE_COUNT} cases, found ${caseNames.length}. ` +
      'Continuing anyway. The results will not be comparable with a full run.'
    );
  }

  try {
    await mkdir(RESULTS_DIR, { recursive: true });
    await mkdir(TRAJECTORIES_DIR, { recursive: true });
    await mkdir(CACHE_DIR, { recursive: true });
  } catch (err) {
    console.error(`error: could not create output directories: ${err.message}`);
    return 1;
  }

  console.log(`Model ${MODEL}, temperature ${TEMPERATURE}, max output tokens ${MAX_TOKENS}\n`);

  const runStartedAt = performance.now();
  const records = [];

  for (const [i, caseName] of caseNames.entries()) {
    let record;
    let prompt;
    try {
      ({ record, prompt } = await runCase(caseName));
    } catch (err) {
      // Nothing a single case does may end the run.
      record = {
        name: caseName,
        status: 'api_failed',
        source: 'api',
        findings: [],
        rawReply: null,
        elapsedSeconds: 0,
        promptTokens: 0,
        outputTokens: 0,
        error: `unexpected failure: ${err.message}`
      };
      prompt = '(the run failed before or during the call)';
    }

    console.log(reportLine(i + 1, caseNames.length, record));
    if (record.error) console.log(`         ${record.error}`);

    try {
      await writeFile(
        join(TRAJECTORIES_DIR, `baseline-${record.name}.md`),
        trajectoryMarkdown(record, prompt),
        'utf8'
      );
    } catch (err) {
      console.error(`  warning: could not write trajectory for ${record.name}: ${err.message}`);
    }

    records.push(record);
  }

  const totalRuntimeSeconds = (performance.now() - runStartedAt) / 1000;
  const totalPromptTokens = records.reduce((sum, r) => sum + r.promptTokens, 0);
  const totalOutputTokens = records.reduce((sum, r) => sum + r.outputTokens, 0);
  const statusCounts = { ok: 0, parse_failed: 0, api_failed: 0 };
  for (const r of records) statusCounts[r.status] += 1;

  const output = {
    stage: 'baseline',
    model: MODEL,
    temperature: TEMPERATURE,
    maxTokens: MAX_TOKENS,
    runTimestamp: new Date().toISOString(),
    totalRuntimeSeconds: Number(totalRuntimeSeconds.toFixed(2)),
    totalPromptTokens,
    totalOutputTokens,
    statusCounts,
    cases: records.map((r) => ({
      name: r.name,
      status: r.status,
      source: r.source,
      findings: r.findings,
      rawReply: r.rawReply,
      elapsedSeconds: Number(r.elapsedSeconds.toFixed(2)),
      promptTokens: r.promptTokens,
      outputTokens: r.outputTokens,
      error: r.error
    }))
  };

  try {
    await writeFile(RESULTS_FILE, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error(`error: could not write ${RESULTS_FILE}: ${err.message}`);
    return 1;
  }

  console.log('');
  console.log(`Total runtime:      ${totalRuntimeSeconds.toFixed(2)}s`);
  console.log(`Total prompt tokens: ${totalPromptTokens}`);
  console.log(`Total output tokens: ${totalOutputTokens}`);
  console.log(
    `Status: ok ${statusCounts.ok}, parse_failed ${statusCounts.parse_failed}, ` +
    `api_failed ${statusCounts.api_failed}`
  );
  console.log(`Wrote ${RESULTS_FILE}`);

  // parse_failed and api_failed are results, not crashes. A later stage runs
  // after this one in a chained npm script, so the run still exits 0.
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`error: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
