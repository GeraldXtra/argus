// agent/run.js
//
// Two passes over every case.
//
// Pass 1 is the baseline call unchanged: one instruction, one contract, one
// reply, parsed the same way. The instruction itself is not held in this
// file. It is read at run time from prompts/01-find.md, so there is only ever
// one copy of it and the two cannot drift apart.
//
// Pass 2 puts each candidate finding on trial on its own. One call per
// candidate, carrying that candidate's claim, the whole contract with line
// numbers, and the lines around the one the claim cites. The verifier may
// confirm a candidate, correct the line it cites, or reject it outright. It
// may never add one: everything it returns beyond three fields is discarded.
//
// The baseline reports every suspicion it has, and roughly half of them are
// false alarms. This stage makes each suspicion argue for itself before it is
// allowed into the output.
//
// Reads  prompts/01-find.md, prompts/02-verify.md, cases/<name>/contract.sol
// Writes results/agent.json, trajectories/agent-<case>.md, .cache/agent-*.json
//
// cases/<name>/contract.sol is the only file this stage ever opens inside a
// case directory. The expected result for a case is never read, in either
// pass, because an agent that has seen what it is being marked against
// produces a number that means nothing.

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
const PROMPTS_DIR = join(ROOT, 'prompts');
const RESULTS_DIR = join(ROOT, 'results');
const TRAJECTORIES_DIR = join(ROOT, 'trajectories');
const CACHE_DIR = join(ROOT, '.cache');
const RESULTS_FILE = join(RESULTS_DIR, 'agent.json');
const FIND_PROMPT_FILE = join(PROMPTS_DIR, '01-find.md');
const VERIFY_PROMPT_FILE = join(PROMPTS_DIR, '02-verify.md');

/** Folders under cases/ that are scaffolding rather than an evaluation case. */
const SKIPPED_CASES = new Set(['01-example']);

/** The evaluation set is ten cases. Anything else is a warning, not a stop. */
const EXPECTED_CASE_COUNT = 10;

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

/**
 * Most candidates a single case may put through verification. A case that
 * returns more than this is being noisy rather than thorough, and the tail of
 * a long list is where the weakest claims sit. The surplus is dropped, not
 * kept unverified, and every dropped one is recorded.
 */
const MAX_CANDIDATES_PER_CASE = 6;

/**
 * Hard ceiling on real API calls for the whole run. Cache hits are free and
 * are never counted here, so a resumed run is not stopped by a budget it did
 * not spend.
 *
 * One `complete()` call counts as one, which is what the caller can see.
 * lib/llm.js may retry a transport failure inside that call up to three
 * times; those retries are the client's business and are not counted twice.
 */
const API_CALL_CAP = 80;

/** Lines quoted either side of the cited line as the region under test. */
const WINDOW_RADIUS = 5;

// ---------------------------------------------------------------------------
// Prompts
//
// Both prompts live under prompts/ and are read here. Neither is duplicated
// in this file, so editing a prompt changes what the run sends and there is
// no second copy to forget about.
// ---------------------------------------------------------------------------

/** Placeholders prompts/02-verify.md must contain, filled in one pass. */
const PLACEHOLDER_PATTERN = /\{\{(BUG|LINE|WINDOW|SOURCE)\}\}/g;
const REQUIRED_PLACEHOLDERS = ['{{BUG}}', '{{LINE}}', '{{WINDOW}}', '{{SOURCE}}'];

/**
 * prompts/01-find.md holds the pass 1 instruction and nothing else. It is
 * stored without a trailing newline, so its bytes are exactly the
 * instruction. The trim below removes only a trailing newline an editor may
 * have added; it cannot alter the instruction.
 */
async function loadFindInstruction() {
  const text = await readFile(FIND_PROMPT_FILE, 'utf8');
  const instruction = text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (instruction.trim() === '') {
    throw new Error(`${FIND_PROMPT_FILE} is empty, so pass 1 has no instruction to send`);
  }
  return instruction;
}

/**
 * prompts/02-verify.md is a template. Every placeholder must be present, or
 * a verification call would go out missing the claim or the source, which is
 * a silent way to get meaningless verdicts.
 */
async function loadVerifyTemplate() {
  const template = (await readFile(VERIFY_PROMPT_FILE, 'utf8')).replace(/\r\n/g, '\n');
  const missing = REQUIRED_PLACEHOLDERS.filter((name) => !template.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `${VERIFY_PROMPT_FILE} is missing the placeholder${missing.length > 1 ? 's' : ''} ` +
      `${missing.join(', ')}, so a verification prompt would go out incomplete`
    );
  }
  return template;
}

/** Exactly how the baseline assembles it: instruction, blank line, source. */
function buildFindPrompt(instruction, contractSource) {
  return `${instruction}\n\n${contractSource}`;
}

/**
 * Single pass substitution. A function replacement is used so that a dollar
 * sign in a bug text is a dollar sign, and so that a value which happens to
 * contain a placeholder is not expanded a second time.
 */
function buildVerifyPrompt(template, values) {
  PLACEHOLDER_PATTERN.lastIndex = 0;
  return template.replace(PLACEHOLDER_PATTERN, (_, key) => values[key]);
}

// ---------------------------------------------------------------------------
// Cache
//
// Keyed on the pass name, the case name, the MODEL constant and a hash of the
// prompt sent, so a crash or a power cut resumes, while changing the model or
// either prompt misses the cache rather than serving a stale answer. The pass
// name is in both the hash and the file name, so a pass 1 entry and a pass 2
// entry can never be mistaken for one another.
// ---------------------------------------------------------------------------

function cachePathFor(pass, caseName, prompt) {
  const digest = createHash('sha256')
    .update(`${pass}\n${MODEL}\n${TEMPERATURE}\n${MAX_TOKENS}\n${prompt}`)
    .digest('hex')
    .slice(0, 16);
  return join(CACHE_DIR, `agent-${pass}-${caseName}-${digest}.json`);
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

async function writeCache(file, pass, caseName, reply, elapsedSeconds) {
  const entry = {
    pass,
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
// Calling the model
// ---------------------------------------------------------------------------

/** Run wide counters. Cache hits and API calls are counted apart, always. */
const usage = { apiCalls: 0, cacheHits: 0, capReached: false };

/**
 * One call, cache first.
 *
 * The cache is consulted before the budget is, so a run that has spent its
 * whole allowance still serves every answer it already has on disk.
 *
 * @returns {{outcome:'cache'|'api'|'blocked'|'failed', text:string|null,
 *            promptTokens:number, outputTokens:number,
 *            elapsedSeconds:number, error:string|null}}
 */
async function callModel(pass, caseName, prompt, { allowApi }) {
  const blank = { text: null, promptTokens: 0, outputTokens: 0, elapsedSeconds: 0, error: null };
  const cacheFile = cachePathFor(pass, caseName, prompt);

  const cached = await readCache(cacheFile);
  if (cached) {
    usage.cacheHits += 1;
    return {
      ...blank,
      outcome: 'cache',
      text: cached.text,
      promptTokens: cached.promptTokens,
      outputTokens: cached.outputTokens,
      elapsedSeconds: typeof cached.elapsedSeconds === 'number' ? cached.elapsedSeconds : 0
    };
  }

  if (!allowApi) {
    usage.capReached = true;
    return { ...blank, outcome: 'blocked', error: `API call cap of ${API_CALL_CAP} reached` };
  }

  const startedAt = performance.now();
  usage.apiCalls += 1;
  let reply;
  try {
    reply = await complete(prompt);
  } catch (err) {
    return { ...blank, outcome: 'failed', elapsedSeconds: (performance.now() - startedAt) / 1000, error: err.message };
  }
  const elapsedSeconds = (performance.now() - startedAt) / 1000;

  try {
    await writeCache(cacheFile, pass, caseName, reply, elapsedSeconds);
  } catch (err) {
    // A failed cache write costs a repeat call next run. It is not a result.
    console.error(`  warning: could not write ${pass} cache for ${caseName}: ${err.message}`);
  }

  return {
    ...blank,
    outcome: 'api',
    text: reply.text,
    promptTokens: reply.promptTokens,
    outputTokens: reply.outputTokens,
    elapsedSeconds
  };
}

// ---------------------------------------------------------------------------
// Pass 1 reply handling
//
// Copied from the baseline deliberately. Pass 1 must parse exactly as the
// baseline parses, or a difference in the score could come from the parser
// rather than from the verification this stage is here to test.
// ---------------------------------------------------------------------------

/**
 * Strips a surrounding markdown code fence, including a ```json opener.
 * The model commonly wraps JSON in a fence and an unstripped fence fails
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
 * Parses the pass 1 reply into candidate findings. Candidates are stored
 * exactly as returned: nothing is normalised, renamed or reordered here.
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
// Candidates
// ---------------------------------------------------------------------------

function isPlainFinding(candidate) {
  return Boolean(candidate) && typeof candidate === 'object' && !Array.isArray(candidate);
}

function bugTextOf(candidate) {
  return isPlainFinding(candidate) ? String(candidate.bug ?? '') : String(candidate ?? '');
}

function citedLineValueOf(candidate) {
  return isPlainFinding(candidate) ? (candidate.line ?? null) : null;
}

/**
 * Identity of a candidate for deduplication: the bug text and the line value
 * together, compared exactly, so the number 20 and the string "20" stay
 * apart. A candidate that is not an object is compared whole.
 */
function candidateKey(candidate) {
  if (!isPlainFinding(candidate)) return `raw:${JSON.stringify(candidate ?? null)}`;
  return `pair:${JSON.stringify([candidate.bug ?? null, candidate.line ?? null])}`;
}

/**
 * Drops candidates whose bug text and line are both identical to one already
 * seen in this case. Verifying the same claim twice spends a call to learn
 * nothing and counts a single false alarm twice over.
 */
function dedupeCandidates(candidates) {
  const kept = [];
  const dropped = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const key = candidateKey(candidate);
    if (seen.has(key)) {
      dropped.push(candidate);
      continue;
    }
    seen.add(key);
    kept.push(candidate);
  }
  return { kept, dropped };
}

/**
 * The shape eval/run.js reads: exactly bug, line and severity, with the
 * values pass 1 produced. Only the line may change, and only when the
 * verifier returned wrong_line with a usable number. A value the model never
 * supplied stays absent, because JSON.stringify drops an undefined.
 *
 * A candidate that is not an object is passed through untouched rather than
 * reshaped into something the baseline would never have produced.
 */
function shapeKeptFinding(candidate, correctedLine) {
  if (!isPlainFinding(candidate)) return candidate;
  return {
    bug: candidate.bug,
    line: correctedLine === null ? candidate.line : correctedLine,
    severity: candidate.severity
  };
}

// ---------------------------------------------------------------------------
// Source lines
// ---------------------------------------------------------------------------

/** Hyphen, en dash, em dash and the hyphen variants models emit. */
const RANGE_PATTERN = /^[ \t]*(\d+)[ \t]*[-‐‑‒–—][ \t]*(\d+)/;

/**
 * Splits the contract the way a person reading it in an editor would count.
 * A single trailing newline does not create a phantom last line.
 */
function sourceLines(contractSource) {
  const lines = contractSource.replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * The one line a claim points at, as an integer, or null when the claim gave
 * nothing that can be read as one. A range is taken at its start, which is
 * where the region to quote should be centred.
 */
function citedLineNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : null;
  if (typeof value !== 'string') return null;
  const range = RANGE_PATTERN.exec(value);
  if (range) return Number.parseInt(range[1], 10);
  const first = /\d+/.exec(value);
  return first ? Number.parseInt(first[0], 10) : null;
}

function numberedSource(lines) {
  const width = String(lines.length).length;
  return lines.map((text, i) => `${String(i + 1).padStart(width, ' ')} | ${text}`).join('\n');
}

/**
 * The cited line and WINDOW_RADIUS lines either side, quoted on their own as
 * the region the claim is about. A claim citing nothing, or citing a line
 * outside the file, gets a note saying so rather than an empty block: that
 * fact is itself evidence the verifier should weigh.
 */
function windowAround(lines, cited) {
  if (cited === null) {
    return '(no lines could be quoted: the claim cited no line number that can be read as an integer)';
  }
  const start = Math.max(1, cited - WINDOW_RADIUS);
  const end = Math.min(lines.length, cited + WINDOW_RADIUS);
  if (start > lines.length || end < start) {
    return `(no lines could be quoted: the claim cited line ${cited}, and this contract has ${lines.length} lines)`;
  }
  const width = String(lines.length).length;
  const quoted = [];
  for (let n = start; n <= end; n++) {
    const marker = n === cited ? '>' : ' ';
    quoted.push(`${marker} ${String(n).padStart(width, ' ')} | ${lines[n - 1]}`);
  }
  return quoted.join('\n');
}

// ---------------------------------------------------------------------------
// Pass 2 reply handling
// ---------------------------------------------------------------------------

/**
 * Parses one JSON object out of a verification reply. The fence stripper runs
 * first; if the reply still will not parse, the span from the first brace to
 * the last is tried, which recovers a reply that arrived wrapped in a
 * sentence. Anything else is unparseable and the caller fails open.
 */
function parseJsonObject(text) {
  const attempt = (candidate) => {
    try {
      const value = JSON.parse(candidate);
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
      return null;
    }
  };

  const stripped = stripCodeFence(text);
  const direct = attempt(stripped);
  if (direct) return direct;

  const first = stripped.indexOf('{');
  const last = stripped.lastIndexOf('}');
  if (first !== -1 && last > first) return attempt(stripped.slice(first, last + 1));
  return null;
}

/**
 * Lowercases and settles the spacing of a verdict, so "Wrong Line" and
 * "wrong-line" are the wrong_line they obviously mean. Anything that still
 * does not read as one of the three verdicts is handled as unknown, and the
 * finding is kept.
 */
function normaliseVerdict(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/^[^a-z_]+/, '')
    .replace(/[^a-z_]+$/, '');
}

/**
 * A corrected line is usable only when it is an integer inside the contract.
 * A number outside the file would move the finding somewhere worse than
 * where it started, so it is treated as no correction at all.
 */
function usableCorrectedLine(value, lineCount) {
  let n = null;
  if (typeof value === 'number' && Number.isInteger(value)) n = value;
  else if (typeof value === 'string' && /^[ \t]*-?\d+[ \t]*$/.test(value)) n = Number.parseInt(value, 10);
  if (n === null || n < 1 || n > lineCount) return null;
  return n;
}

function collapse(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Verifying one candidate
//
// The verifier may confirm a claim, move it to a different line, or reject
// it. It may never add one: only the three documented fields are read, and
// everything else in its reply is discarded here.
//
// Every path that is not a clean verdict keeps the finding. Failing open is
// safer than deleting evidence because a call timed out or a reply arrived
// malformed, and a stage that silently drops findings when the network is
// having a bad day is a stage whose score cannot be trusted.
// ---------------------------------------------------------------------------

async function verifyCandidate({ caseName, candidate, index, template, lines, numbered, allowApi }) {
  const citedValue = citedLineValueOf(candidate);
  const cited = citedLineNumber(citedValue);

  const prompt = buildVerifyPrompt(template, {
    BUG: bugTextOf(candidate) || '(the reviewer gave no bug text)',
    LINE: citedValue === null || citedValue === undefined ? '(the reviewer gave no line)' : String(citedValue),
    WINDOW: windowAround(lines, cited),
    SOURCE: numbered
  });

  const entry = {
    index,
    bug: bugTextOf(candidate),
    citedLine: citedValue ?? null,
    verdict: null,
    correctedLine: null,
    reason: '',
    outcome: 'verification_failed',
    source: null,
    elapsedSeconds: 0,
    promptTokens: 0,
    outputTokens: 0
  };

  const call = await callModel('verify', caseName, prompt, { allowApi });
  entry.elapsedSeconds = Number(call.elapsedSeconds.toFixed(2));
  entry.promptTokens = call.promptTokens;
  entry.outputTokens = call.outputTokens;
  if (call.outcome === 'cache' || call.outcome === 'api') entry.source = call.outcome;

  if (call.outcome === 'blocked') {
    entry.outcome = 'verification_skipped';
    entry.reason = `not verified: ${call.error}, so the candidate is kept unchanged`;
    return { entry, keep: true, correctedLine: null, prompt, rawReply: null };
  }

  if (call.outcome === 'failed') {
    entry.outcome = 'verification_failed';
    entry.reason = `the verification call failed (${collapse(call.error)}), so the candidate is kept unchanged`;
    return { entry, keep: true, correctedLine: null, prompt, rawReply: null };
  }

  const parsed = parseJsonObject(call.text);
  if (!parsed) {
    entry.outcome = 'verification_failed';
    entry.reason = 'the verification reply was not a JSON object, so the candidate is kept unchanged';
    return { entry, keep: true, correctedLine: null, prompt, rawReply: call.text };
  }

  // Only these three fields are read. Anything else the verifier returned,
  // including any extra finding it tried to smuggle in, is discarded here.
  const verdict = normaliseVerdict(parsed.verdict);
  const proposed = usableCorrectedLine(parsed.corrected_line, lines.length);
  entry.verdict = verdict === '' ? null : verdict;
  entry.reason = collapse(parsed.reason);

  if (verdict === 'confirmed') {
    entry.outcome = 'kept';
    return { entry, keep: true, correctedLine: null, prompt, rawReply: call.text };
  }

  if (verdict === 'rejected') {
    entry.outcome = 'dropped';
    return { entry, keep: false, correctedLine: null, prompt, rawReply: call.text };
  }

  if (verdict === 'wrong_line') {
    if (proposed === null) {
      entry.outcome = 'verification_incomplete';
      entry.reason = collapse(
        `${entry.reason} [wrong_line was returned without a line number inside the contract, ` +
        'so the candidate is kept on its original line]'
      );
      return { entry, keep: true, correctedLine: null, prompt, rawReply: call.text };
    }
    entry.correctedLine = proposed;
    entry.outcome = 'line_corrected';
    return { entry, keep: true, correctedLine: proposed, prompt, rawReply: call.text };
  }

  entry.outcome = 'verification_incomplete';
  entry.reason = collapse(
    `${entry.reason} [verdict "${collapse(parsed.verdict)}" is not one of confirmed, rejected or wrong_line, ` +
    'so the candidate is kept unchanged]'
  );
  return { entry, keep: true, correctedLine: null, prompt, rawReply: call.text };
}

// ---------------------------------------------------------------------------
// One case
// ---------------------------------------------------------------------------

/**
 * @param {number} reservedApiCalls  One call per case still to come after
 *   this one, held back so that every case gets its pass 1 even when
 *   verification is hungry. Without it a long run could spend the whole
 *   allowance verifying case three and report the last seven as empty.
 */
async function runCase(caseName, { findInstruction, verifyTemplate, reservedApiCalls }) {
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
    error: null,
    candidateFindings: [],
    duplicatesDropped: 0,
    verificationLog: []
  };

  const trail = { findPrompt: null, verifications: [], duplicates: [] };
  let callsMade = 0;
  let apiCallsMade = 0;

  let contractSource;
  try {
    contractSource = await readFile(contractPath, 'utf8');
  } catch (err) {
    record.status = 'api_failed';
    record.error = `could not read ${contractPath}: ${err.message}`;
    trail.findPrompt = '(contract.sol could not be read, so no prompt was built)';
    return { record, trail };
  }

  // -- Pass 1 ---------------------------------------------------------------

  const findPrompt = buildFindPrompt(findInstruction, contractSource);
  trail.findPrompt = findPrompt;

  const apiCallsBeforeFind = usage.apiCalls;
  const find = await callModel('find', caseName, findPrompt, {
    allowApi: usage.apiCalls < API_CALL_CAP
  });
  callsMade += 1;
  apiCallsMade += usage.apiCalls - apiCallsBeforeFind;

  record.elapsedSeconds += find.elapsedSeconds;
  record.promptTokens += find.promptTokens;
  record.outputTokens += find.outputTokens;

  if (find.outcome === 'blocked' || find.outcome === 'failed') {
    record.status = 'api_failed';
    record.error =
      find.outcome === 'blocked'
        ? `pass 1 was not sent: ${find.error}`
        : find.error;
    return { record, trail };
  }

  record.rawReply = find.text;

  const parsed = parseFindings(record.rawReply);
  if (!parsed.ok) {
    record.status = 'parse_failed';
    record.error = parsed.error;
    record.source = apiCallsMade === 0 ? 'cache' : 'api';
    return { record, trail };
  }
  record.candidateFindings = parsed.findings;

  // An empty array is a result, not a failure. 04-force is a control whose
  // correct output is exactly this, so it must not be punished for it.
  if (record.candidateFindings.length === 0) {
    record.findings = [];
    record.source = apiCallsMade === 0 ? 'cache' : 'api';
    return { record, trail };
  }

  // -- Between the passes ---------------------------------------------------

  const { kept: unique, dropped: duplicates } = dedupeCandidates(record.candidateFindings);
  record.duplicatesDropped = duplicates.length;
  trail.duplicates = duplicates;

  const toVerify = unique.slice(0, MAX_CANDIDATES_PER_CASE);
  const surplus = unique.slice(MAX_CANDIDATES_PER_CASE);

  const lines = sourceLines(contractSource);
  const numbered = numberedSource(lines);

  // -- Pass 2, one call per candidate ---------------------------------------

  const findings = [];
  for (const [i, candidate] of toVerify.entries()) {
    const apiCallsBeforeVerify = usage.apiCalls;
    const result = await verifyCandidate({
      caseName,
      candidate,
      index: i + 1,
      template: verifyTemplate,
      lines,
      numbered,
      // One call per case still to come is held back for its pass 1.
      allowApi: usage.apiCalls + reservedApiCalls < API_CALL_CAP
    });
    callsMade += 1;
    apiCallsMade += usage.apiCalls - apiCallsBeforeVerify;

    record.elapsedSeconds += result.entry.elapsedSeconds;
    record.promptTokens += result.entry.promptTokens;
    record.outputTokens += result.entry.outputTokens;
    record.verificationLog.push(result.entry);
    trail.verifications.push({
      candidate,
      entry: result.entry,
      prompt: result.prompt,
      rawReply: result.rawReply
    });

    if (result.keep) findings.push(shapeKeptFinding(candidate, result.correctedLine));
  }

  // Candidates past the per case limit are dropped rather than smuggled
  // through unverified, and each one is recorded so the drop is visible.
  for (const [i, candidate] of surplus.entries()) {
    const entry = {
      index: MAX_CANDIDATES_PER_CASE + i + 1,
      bug: bugTextOf(candidate),
      citedLine: citedLineValueOf(candidate) ?? null,
      verdict: null,
      correctedLine: null,
      reason:
        `dropped without verification: this case returned ${unique.length} candidates after ` +
        `deduplication and only the first ${MAX_CANDIDATES_PER_CASE} are verified`,
      outcome: 'unverified',
      source: null,
      elapsedSeconds: 0,
      promptTokens: 0,
      outputTokens: 0
    };
    record.verificationLog.push(entry);
    trail.verifications.push({ candidate, entry, prompt: null, rawReply: null });
  }

  record.findings = findings;
  record.source = callsMade > 0 && apiCallsMade === 0 ? 'cache' : 'api';
  return { record, trail };
}

// ---------------------------------------------------------------------------
// Trajectory
//
// Four backtick fences, because the contract source and the model replies can
// each contain three backtick fences of their own.
// ---------------------------------------------------------------------------

function decisionLine(entry) {
  switch (entry.outcome) {
    case 'kept':
      return 'KEPT — confirmed, unchanged';
    case 'line_corrected':
      return `KEPT — line corrected from ${entry.citedLine ?? 'none'} to ${entry.correctedLine}`;
    case 'dropped':
      return 'DROPPED — rejected by the verifier';
    case 'verification_incomplete':
      return 'KEPT unchanged — verification_incomplete';
    case 'verification_failed':
      return 'KEPT unchanged — verification_failed';
    case 'verification_skipped':
      return 'KEPT unchanged — verification_skipped, the API call cap was reached';
    case 'unverified':
      return `DROPPED — unverified, past the limit of ${MAX_CANDIDATES_PER_CASE} candidates for one case`;
    default:
      return `KEPT unchanged — ${entry.outcome}`;
  }
}

function describeCandidate(candidate) {
  if (!isPlainFinding(candidate)) return `(not an object) ${JSON.stringify(candidate ?? null)}`;
  return `${bugTextOf(candidate) || '(no bug text)'} — line ${
    candidate.line ?? 'none'} — severity ${candidate.severity ?? 'none'}`;
}

function trajectoryMarkdown(record, trail) {
  const keptCount = record.findings.length;
  const verifiedCount = record.verificationLog.filter((e) => e.outcome !== 'unverified').length;
  const droppedCount = record.verificationLog.length - keptCount;

  const lines = [
    `# agent — ${record.name}`,
    '',
    'Two passes. Pass 1 asks for findings, exactly as the baseline does. Pass 2',
    'puts each candidate on trial on its own, one call each, and only what',
    'survives reaches the findings below.',
    '',
    `- model: \`${MODEL}\``,
    `- temperature: ${TEMPERATURE}`,
    `- max output tokens: ${MAX_TOKENS}`,
    `- source: ${record.source}`,
    `- status: ${record.status}`,
    `- elapsed: ${record.elapsedSeconds.toFixed(2)} s`,
    `- prompt tokens: ${record.promptTokens}`,
    `- output tokens: ${record.outputTokens}`,
    `- candidates from pass 1: ${record.candidateFindings.length}`,
    `- exact duplicates dropped: ${record.duplicatesDropped}`,
    `- candidates verified: ${verifiedCount}`,
    `- findings kept: ${keptCount}`,
    `- candidates dropped: ${droppedCount}`,
    ''
  ];
  if (record.error) lines.push(`- error: ${record.error}`, '');

  lines.push(
    '## Pass 1 — find',
    '',
    '### Prompt sent',
    '',
    '````text',
    trail.findPrompt === null ? '(no prompt was built)' : trail.findPrompt,
    '````',
    '',
    '### Reply received',
    '',
    '````text',
    record.rawReply === null ? '(no reply: the call did not return)' : record.rawReply,
    '````',
    '',
    `### Candidates parsed from that reply: ${record.candidateFindings.length}`,
    ''
  );

  if (record.candidateFindings.length === 0) {
    lines.push(
      record.status === 'ok'
        ? 'Pass 1 reported no vulnerabilities. That is a valid result, so pass 2 was skipped and the findings are empty.'
        : 'Pass 1 produced no usable candidates, so pass 2 was skipped.',
      ''
    );
  } else {
    for (const [i, candidate] of record.candidateFindings.entries()) {
      lines.push(`${i + 1}. ${describeCandidate(candidate)}`);
    }
    lines.push('');
  }

  if (record.duplicatesDropped > 0) {
    lines.push(
      `### Exact duplicates dropped before verification: ${record.duplicatesDropped}`,
      '',
      'Same bug text and same line as a candidate already listed above.',
      ''
    );
    for (const candidate of trail.duplicates) lines.push(`- ${describeCandidate(candidate)}`);
    lines.push('');
  }

  if (trail.verifications.length > 0) {
    lines.push('## Pass 2 — verify, one call per candidate', '');
    for (const [i, step] of trail.verifications.entries()) {
      lines.push(
        `### Candidate ${i + 1} of ${trail.verifications.length} — ${describeCandidate(step.candidate)}`,
        ''
      );
      if (step.prompt === null) {
        lines.push('No verification call was made for this candidate.', '');
      } else {
        lines.push(
          '#### Verification prompt sent',
          '',
          '````text',
          step.prompt,
          '````',
          '',
          '#### Reply received',
          '',
          '````text',
          step.rawReply === null ? '(no reply: the call did not return)' : step.rawReply,
          '````',
          ''
        );
      }
      lines.push(
        '#### Decision',
        '',
        `**${decisionLine(step.entry)}**`,
        '',
        `- verdict: ${step.entry.verdict === null ? 'none' : step.entry.verdict}`,
        `- corrected_line: ${step.entry.correctedLine === null ? 'null' : step.entry.correctedLine}`,
        `- reason: ${step.entry.reason || '(none given)'}`,
        `- outcome: ${step.entry.outcome}`,
        ''
      );
    }
  }

  lines.push(
    `## Final findings: ${keptCount}`,
    '',
    'This is the array written to results/agent.json for this case.',
    '',
    '````json',
    JSON.stringify(record.findings, null, 2),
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

function reportLine(index, total, record) {
  const kept = record.findings.length;
  const dropped = record.verificationLog.length - kept;
  const position = `[${String(index).padStart(String(total).length, ' ')}/${total}]`;
  const name = record.name.padEnd(16, ' ');
  const source = record.source.padEnd(5, ' ');
  const elapsed = `${record.elapsedSeconds.toFixed(2)}s`.padStart(8, ' ');
  const counts =
    `${String(record.candidateFindings.length).padStart(2, ' ')} candidates  ` +
    `${String(kept).padStart(2, ' ')} kept  ` +
    `${String(dropped).padStart(2, ' ')} dropped`;
  const suffix = record.status === 'ok' ? '' : `  ${record.status}`;
  return `${position} ${name} ${source} ${elapsed}  ${counts}${suffix}`;
}

async function main() {
  // The key is read from the environment only, and never printed or written.
  try {
    getApiKey();
  } catch (err) {
    console.error(`error: ${err.message}`);
    return 1;
  }

  let findInstruction;
  let verifyTemplate;
  try {
    findInstruction = await loadFindInstruction();
    verifyTemplate = await loadVerifyTemplate();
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

  console.log(`Model ${MODEL}, temperature ${TEMPERATURE}, max output tokens ${MAX_TOKENS}`);
  console.log(`Pass 1 instruction from prompts/01-find.md, pass 2 template from prompts/02-verify.md`);
  console.log(
    `At most ${MAX_CANDIDATES_PER_CASE} candidates verified per case, ` +
    `at most ${API_CALL_CAP} real API calls for the run\n`
  );

  const runStartedAt = performance.now();
  const records = [];
  let capWarned = false;

  for (const [i, caseName] of caseNames.entries()) {
    let record;
    let trail;
    try {
      ({ record, trail } = await runCase(caseName, {
        findInstruction,
        verifyTemplate,
        reservedApiCalls: caseNames.length - i - 1
      }));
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
        error: `unexpected failure: ${err.message}`,
        candidateFindings: [],
        duplicatesDropped: 0,
        verificationLog: []
      };
      trail = { findPrompt: '(the run failed before or during the call)', verifications: [], duplicates: [] };
    }

    console.log(reportLine(i + 1, caseNames.length, record));
    if (record.duplicatesDropped > 0) {
      console.log(`         ${record.duplicatesDropped} exact duplicate candidate(s) dropped before verification`);
    }
    const unverified = record.verificationLog.filter((e) => e.outcome === 'unverified').length;
    if (unverified > 0) {
      console.log(
        `         WARNING: ${unverified} candidate(s) past the limit of ${MAX_CANDIDATES_PER_CASE} ` +
        'were dropped without verification'
      );
    }
    const skipped = record.verificationLog.filter((e) => e.outcome === 'verification_skipped').length;
    if (skipped > 0) {
      console.log(`         WARNING: ${skipped} candidate(s) kept unverified because the API call cap was reached`);
    }
    const failed = record.verificationLog.filter((e) => e.outcome === 'verification_failed').length;
    if (failed > 0) {
      console.log(`         WARNING: ${failed} verification call(s) failed; those candidates were kept unchanged`);
    }
    const incomplete = record.verificationLog.filter((e) => e.outcome === 'verification_incomplete').length;
    if (incomplete > 0) {
      console.log(`         ${incomplete} verdict(s) were incomplete; those candidates were kept unchanged`);
    }
    if (record.error) console.log(`         ${record.error}`);

    if (usage.capReached && !capWarned) {
      capWarned = true;
      console.warn(
        `\nWARNING: the cap of ${API_CALL_CAP} real API calls has been reached. ` +
        'Verification calls stop here. Every remaining candidate is kept unchanged and ' +
        'marked verification_skipped, and the run still finishes and writes its results.\n'
      );
    }

    try {
      await writeFile(
        join(TRAJECTORIES_DIR, `agent-${record.name}.md`),
        trajectoryMarkdown(record, trail),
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

  const totalCandidates = records.reduce((sum, r) => sum + r.candidateFindings.length, 0);
  const totalDuplicatesDropped = records.reduce((sum, r) => sum + r.duplicatesDropped, 0);
  const totalKept = records.reduce((sum, r) => sum + r.findings.length, 0);
  const totalDropped = records.reduce((sum, r) => sum + r.verificationLog.length - r.findings.length, 0);

  const outcomeCounts = {};
  for (const r of records) {
    for (const entry of r.verificationLog) {
      outcomeCounts[entry.outcome] = (outcomeCounts[entry.outcome] ?? 0) + 1;
    }
  }

  const output = {
    // The first nine keys, and the nine keys of every case, are the shape
    // results/baseline.json already has, so eval/run.js reads this file with
    // no change of its own. Everything after them is an addition.
    stage: 'agent',
    model: MODEL,
    temperature: TEMPERATURE,
    maxTokens: MAX_TOKENS,
    runTimestamp: new Date().toISOString(),
    totalRuntimeSeconds: Number(totalRuntimeSeconds.toFixed(2)),
    totalPromptTokens,
    totalOutputTokens,
    statusCounts,
    apiCalls: usage.apiCalls,
    cacheHits: usage.cacheHits,
    apiCallCap: API_CALL_CAP,
    apiCallCapReached: usage.capReached,
    maxCandidatesPerCase: MAX_CANDIDATES_PER_CASE,
    totalCandidateFindings: totalCandidates,
    totalDuplicatesDropped,
    totalFindingsKept: totalKept,
    totalCandidatesDropped: totalDropped,
    verificationOutcomeCounts: outcomeCounts,
    cases: records.map((r) => ({
      name: r.name,
      status: r.status,
      source: r.source,
      findings: r.findings,
      rawReply: r.rawReply,
      elapsedSeconds: Number(r.elapsedSeconds.toFixed(2)),
      promptTokens: r.promptTokens,
      outputTokens: r.outputTokens,
      error: r.error,
      candidateFindings: r.candidateFindings,
      duplicatesDropped: r.duplicatesDropped,
      verificationLog: r.verificationLog
    }))
  };

  try {
    await writeFile(RESULTS_FILE, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error(`error: could not write ${RESULTS_FILE}: ${err.message}`);
    return 1;
  }

  console.log('');
  console.log(`Total runtime:       ${totalRuntimeSeconds.toFixed(2)}s`);
  console.log(`Total prompt tokens: ${totalPromptTokens}`);
  console.log(`Total output tokens: ${totalOutputTokens}`);
  console.log(
    `Candidates from pass 1: ${totalCandidates}  ` +
    `exact duplicates dropped: ${totalDuplicatesDropped}`
  );
  console.log(`Findings kept:       ${totalKept}   candidates dropped: ${totalDropped}`);
  const outcomes = Object.entries(outcomeCounts).sort(([a], [b]) => a.localeCompare(b));
  if (outcomes.length > 0) {
    console.log(`Verification outcomes: ${outcomes.map(([k, v]) => `${k} ${v}`).join(', ')}`);
  }
  console.log(
    `Status: ok ${statusCounts.ok}, parse_failed ${statusCounts.parse_failed}, ` +
    `api_failed ${statusCounts.api_failed}`
  );
  console.log('');
  console.log(`Real API calls made: ${usage.apiCalls}  (cap ${API_CALL_CAP})`);
  console.log(`Cache hits served:   ${usage.cacheHits}  (not counted against the cap)`);
  if (usage.capReached) {
    console.warn(
      `WARNING: the cap of ${API_CALL_CAP} real API calls was reached during this run. ` +
      'Some candidates were kept without being verified. Clear nothing and run again to ' +
      'continue from the cache.'
    );
  }
  console.log(`Wrote ${RESULTS_FILE}`);

  // parse_failed and api_failed are results, not crashes. The run completed
  // and agent.json was written, so it exits 0.
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`error: ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
