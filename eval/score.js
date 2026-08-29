// eval/score.js
//
// Scoring for one case. Entirely offline: no network, no API, and no file
// reads of its own. The caller hands in one expected answer and one findings
// array, and that is everything this file ever sees.
//
// It has no idea which stage produced the findings, or which case they came
// from. scoreFindings(expected, findings) takes two arguments and there is no
// third. That is deliberate: a scorer that can see the stage name is a scorer
// that can favour one stage over the other.

// ---------------------------------------------------------------------------
// Keyword sets
//
// One entry per expected class, keyed by the exact Bug line of the matching
// cases/<name>/answer.md. This object is the whole of the class matching
// rule. Read it, edit it, and nothing else needs touching.
//
// An entry is a list of ALTERNATIVES, any one of which is enough (OR).
// An alternative is either a single keyword, or an array of keywords that
// must all be present (AND).
//
// Comparison is case insensitive and ignores punctuation and spacing on both
// sides, so the keyword 'reentrancy' matches "Reentrancy", "Re-entrancy" and
// "reentrancy attack" alike. The cost of ignoring spacing is that a keyword
// can match across a word boundary, so keep keywords specific and prefer an
// AND group over one very short word.
// ---------------------------------------------------------------------------

export const CLASS_KEYWORDS = {
  'Reentrancy': [
    'reentrancy',
    'reentrant',
    'reenter',
    'recursive call',
    ['external call', 'before state'],
    ['state update', 'after', 'call']
  ],

  'Denial of service through unbounded gas forwarding': [
    'denial of service',
    'dos',
    'griefing',
    'unbounded gas',
    'gas exhaustion',
    'out of gas',
    ['gas', 'infinite loop'],
    ['consume', 'gas']
  ],

  'Denial of service through a reverting recipient': [
    'denial of service',
    'dos',
    'griefing',
    ['revert', 'recipient'],
    ['revert', 'transfer'],
    ['revert', 'king'],
    ['reverting', 'fallback']
  ],

  // The negative control. Never consulted: an expected Bug of None is decided
  // by the control rule below, before any keyword is looked at. Present so
  // that this object really does hold one entry per expected class.
  'None': [],

  'Sensitive data stored in a private state variable': [
    'private',
    'storage',
    'secret',
    'sensitive',
    'publicly readable',
    'on chain',
    'not hidden',
    // 'password' on its own is the subject of the contract, not the class, so
    // it only counts alongside a word about the data being exposed.
    ['password', 'exposed'],
    ['password', 'read']
  ],

  'Authorization based on tx.origin': [
    'tx origin',
    'origin',
    'phishing'
  ],

  'Unrestricted delegatecall with caller controlled data': [
    'delegatecall',
    'delegate call',
    'arbitrary function',
    ['storage', 'collision'],
    ['fallback', 'msg data']
  ],

  'Predictable randomness from on-chain block data': [
    'predictable',
    'randomness',
    'random',
    'blockhash',
    'block hash',
    'block timestamp',
    'prng',
    'entropy',
    'deterministic'
  ],

  'Unprotected public function assigns ownership, contract has no constructor': [
    'constructor',
    'fal1out',
    'initializer',
    'initialization',
    'initialisation',
    'uninitialized owner',
    'takeover',
    ['anyone', 'owner'],
    ['public', 'owner']
  ],

  'Ownership transfer in the receive function bypasses the intended access control': [
    'ownership',
    'owner',
    'access control',
    'takeover',
    'receive',
    'fallback'
  ]
};

/**
 * Expected Bug values that mark a case as a negative control, where the
 * correct output is no findings at all. Compared with punctuation and case
 * ignored, so "N/A" and "n/a" are the same value.
 */
export const CONTROL_BUG_VALUES = ['none', 'n/a', 'no bug', 'no vulnerability'];

/**
 * Words dropped when falling back to plain word overlap, which only happens
 * for an expected class with no entry in CLASS_KEYWORDS above.
 */
const FALLBACK_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'in', 'on', 'to', 'through', 'with',
  'by', 'from', 'for', 'that', 'this', 'its', 'it', 'is', 'are', 'as', 'at',
  'no', 'not', 'has', 'have', 'been', 'be', 'via', 'using', 'use', 'used',
  'based', 'into', 'over', 'under', 'without', 'within', 'contract',
  'function', 'code', 'line', 'bug', 'issue', 'vulnerability', 'problem',
  'allows', 'allow', 'can', 'may', 'when', 'which', 'while'
]);

// ---------------------------------------------------------------------------
// Text normalisation
// ---------------------------------------------------------------------------

/**
 * Lowercases and removes everything that is not a letter or a digit, so
 * "Re-entrancy" and "reentrancy" collapse to the same string. Unicode aware,
 * because model replies carry en dashes, non-breaking hyphens and curly
 * quotes.
 */
function squash(value) {
  return String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function containsKeyword(squashedText, keyword) {
  const needle = squash(keyword);
  return needle.length > 0 && squashedText.includes(needle);
}

/** True when any alternative matches, an array alternative needing all of its keywords. */
function matchesAlternatives(text, alternatives) {
  const hay = squash(text);
  if (!hay) return false;
  for (const alternative of alternatives) {
    const group = Array.isArray(alternative) ? alternative : [alternative];
    if (group.length === 0) continue;
    if (group.every((keyword) => containsKeyword(hay, keyword))) return true;
  }
  return false;
}

/**
 * Looks up the keyword entry for an expected class. Matching on the squashed
 * key means an answer.md whose Bug line gains a comma still finds its entry.
 */
function keywordsFor(expectedBug) {
  const wanted = squash(expectedBug);
  if (!wanted) return null;
  for (const [className, alternatives] of Object.entries(CLASS_KEYWORDS)) {
    if (squash(className) === wanted) return { className, alternatives };
  }
  return null;
}

/**
 * Last resort for an expected class with no entry above: any content word of
 * four or more letters shared with the finding. Every score produced this way
 * says so in its reason, so a missing keyword entry is visible rather than
 * quietly scoring every case zero.
 */
function fallbackMatches(expectedBug, findingBug) {
  const hay = squash(findingBug);
  if (!hay) return false;
  return String(expectedBug ?? '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 3 && !FALLBACK_STOPWORDS.has(word))
    .some((word) => hay.includes(word));
}

// ---------------------------------------------------------------------------
// Line numbers
//
// The expected value is an integer. A finding may give a number, a string, a
// string with words around it, or a range. Everything funnels through here.
// ---------------------------------------------------------------------------

/** Hyphen, en dash, em dash, and the hyphen variants models emit. */
const RANGE_PATTERN = /(\d+)[ \t]*[-‐‑‒–—][ \t]*(\d+)/;
const FIRST_INTEGER_PATTERN = /\d+/;

/**
 * Normalises one line value.
 *
 * @returns {{kind:'none'}|{kind:'single',line:number}|{kind:'range',start:number,end:number}}
 */
export function normaliseLine(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { kind: 'single', line: Math.trunc(value) } : { kind: 'none' };
  }
  if (typeof value !== 'string') return { kind: 'none' };

  const first = FIRST_INTEGER_PATTERN.exec(value);
  if (!first) return { kind: 'none' };

  // A range only counts as one when it starts at the first integer, so
  // "line 21-25" is a range while "line 20, see also 30-35" is the single 20.
  const range = RANGE_PATTERN.exec(value);
  if (range && range.index === first.index) {
    const a = Number.parseInt(range[1], 10);
    const b = Number.parseInt(range[2], 10);
    return { kind: 'range', start: Math.min(a, b), end: Math.max(a, b) };
  }
  return { kind: 'single', line: Number.parseInt(first[0], 10) };
}

/**
 * True when a finding's line value covers the expected line. A missing or
 * non-numeric expected line can never match, so such a case tops out at 0.5.
 */
export function lineMatches(expectedLine, findingLineValue) {
  if (!Number.isInteger(expectedLine)) return false;
  const found = normaliseLine(findingLineValue);
  if (found.kind === 'single') return found.line === expectedLine;
  if (found.kind === 'range') return expectedLine >= found.start && expectedLine <= found.end;
  return false;
}

// ---------------------------------------------------------------------------
// answer.md
//
// Parsed by its five labels, never by line position. A field runs from its
// own label to the next label or the end of the file, which is what lets Why
// wrap across as many lines as it likes. Order is not assumed.
// ---------------------------------------------------------------------------

const ANSWER_LABELS = ['bug', 'line', 'severity', 'why', 'source'];

/** Optional list bullet and optional bold, then one of the five labels, then a colon. */
const LABEL_PATTERN =
  /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*|__)?(Bug|Line|Severity|Why|Source)(?:\*\*|__)?[ \t]*:/gim;

/**
 * Parses one answer.md.
 *
 * The returned object carries the five fields and nothing else. It has no
 * case name and no stage, because scoreFindings() must not be able to see
 * either of them.
 */
export function parseAnswer(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');

  const marks = [];
  LABEL_PATTERN.lastIndex = 0;
  let match;
  while ((match = LABEL_PATTERN.exec(source)) !== null) {
    marks.push({
      label: match[1].toLowerCase(),
      start: match.index,
      valueStart: match.index + match[0].length
    });
  }

  const fields = {};
  for (const [i, mark] of marks.entries()) {
    // First occurrence of a label wins, so a stray "Source:" inside prose
    // cannot overwrite the real one.
    if (fields[mark.label] !== undefined) continue;
    const end = i + 1 < marks.length ? marks[i + 1].start : source.length;
    fields[mark.label] = source.slice(mark.valueStart, end).trim();
  }

  const bug = fields.bug ?? '';
  const rawLine = fields.line ?? '';
  const parsedLine = normaliseLine(rawLine);

  return {
    bug,
    line: rawLine,
    expectedLine: parsedLine.kind === 'single' ? parsedLine.line : null,
    severity: fields.severity ?? '',
    why: fields.why ?? '',
    source: fields.source ?? '',
    isControl: CONTROL_BUG_VALUES.some((value) => squash(value) === squash(bug)),
    missingLabels: ANSWER_LABELS.filter((label) => fields[label] === undefined)
  };
}

// ---------------------------------------------------------------------------
// Scoring
//
//   1.0  a finding matches the expected class AND the expected line
//   0.5  a finding matches the class but not the line
//   0    nothing matches
//
// The single best match scores. Two findings naming the same class score
// once, never twice. Every finding that did not match the class is a false
// alarm; the finding that produced the score never is.
//
// A control case, whose expected Bug is None, scores 1.0 for an empty
// findings array and 0 otherwise, and every finding it reports is a false
// alarm.
// ---------------------------------------------------------------------------

function bugTextOf(finding) {
  return finding && typeof finding === 'object' ? String(finding.bug ?? '') : '';
}

/**
 * Scores one findings array against one expected answer.
 *
 * @param {object} expected  A parseAnswer() result, or any object with bug,
 *                           expectedLine and isControl.
 * @param {Array}  findings  Findings as produced by a stage: objects with
 *                           bug, line and severity.
 * @returns {{score:number, falseAlarms:number, falseAlarmBugs:string[],
 *            matchedFinding:object|null, reason:string}}
 *          falseAlarms is the count and falseAlarmBugs is the matching list
 *          of bug strings.
 */
export function scoreFindings(expected, findings) {
  const list = Array.isArray(findings) ? findings : [];
  const expectedBug = String(expected?.bug ?? '');
  const expectedLine = Number.isInteger(expected?.expectedLine) ? expected.expectedLine : null;
  const isControl =
    expected?.isControl === true ||
    CONTROL_BUG_VALUES.some((value) => squash(value) === squash(expectedBug));

  // Negative control.
  if (isControl) {
    if (list.length === 0) {
      return {
        score: 1,
        falseAlarms: 0,
        falseAlarmBugs: [],
        matchedFinding: null,
        reason: 'control case: no findings reported, which is the expected output'
      };
    }
    const bugs = list.map(bugTextOf);
    return {
      score: 0,
      falseAlarms: bugs.length,
      falseAlarmBugs: bugs,
      matchedFinding: null,
      reason: `control case: expected no findings but ${bugs.length} were reported, so all of them are false alarms`
    };
  }

  const entry = keywordsFor(expectedBug);
  const usedFallback = entry === null;

  let best = null;
  const falseAlarmBugs = [];

  for (const finding of list) {
    const bug = bugTextOf(finding);
    const classMatch = usedFallback
      ? fallbackMatches(expectedBug, bug)
      : matchesAlternatives(bug, entry.alternatives);

    if (!classMatch) {
      falseAlarmBugs.push(bug);
      continue;
    }

    // Matched the class, so this is not a false alarm whether or not it ends
    // up being the finding that scores.
    const onLine = lineMatches(expectedLine, finding?.line);
    const score = onLine ? 1 : 0.5;
    if (best === null || score > best.score) {
      best = { finding, bug, score, onLine };
    }
  }

  const note = usedFallback
    ? ` (no keyword entry for "${expectedBug}", so class matching fell back to word overlap)`
    : '';

  if (best === null) {
    const reason = list.length === 0
      ? `no findings reported, so nothing could match the expected class "${expectedBug}"`
      : `none of the ${list.length} findings matched the expected class "${expectedBug}"`;
    return {
      score: 0,
      falseAlarms: falseAlarmBugs.length,
      falseAlarmBugs,
      matchedFinding: null,
      reason: reason + note
    };
  }

  const shownLine = normaliseLine(best.finding?.line);
  const shownLineText =
    shownLine.kind === 'single' ? String(shownLine.line)
      : shownLine.kind === 'range' ? `${shownLine.start}-${shownLine.end}`
        : 'no line';

  const reason = best.onLine
    ? `"${best.bug}" matched the expected class and the expected line ${expectedLine}`
    : `"${best.bug}" matched the expected class but gave ${shownLineText} rather than the expected line ${
      expectedLine === null ? 'value, which is not an integer' : expectedLine}`;

  return {
    score: best.score,
    falseAlarms: falseAlarmBugs.length,
    falseAlarmBugs,
    matchedFinding: best.finding,
    reason: reason + note
  };
}

export default scoreFindings;
