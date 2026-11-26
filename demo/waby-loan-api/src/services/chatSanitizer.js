/**
 * src/services/chatSanitizer.js
 *
 * Everything that happens to what the applicant typed BEFORE it can reach a model:
 *   - validatePayload(): strict shape check of the whole request (unknown keys are refused, every field has a type and a cap);
 *   - sanitizeText(): removes the things that must never leave the server (NIC numbers, e-mail, phone and long digit runs,
 *     links) and neutralises text that tries to look like instructions to the model (role markers, fake delimiters);
 *   - detectInjection(): flags the classic "ignore your instructions" family so it can be refused without spending a model call.
 *
 * Redaction is deliberately blunt: the model never needs an identifier to explain a screen. The message the applicant sees on
 * their own screen is not changed; only the copy that goes to Google is.
 */
const { ApiError } = require('../middleware/errorHandler');
const { REASON_CODES, LANGS } = require('../data/chatKnowledge');

const MAX_MESSAGE = 500;
const MAX_HISTORY = 6;
const MAX_REASON_CODES = 8;

const TOP_KEYS = new Set(['message', 'step', 'lang', 'loanCategory', 'reasonCodes', 'history', 'facts']);
const FACT_NUMBER_KEYS = ['maxLoan', 'uncappedMaxLoan', 'requestedAmount', 'rate', 'emi', 'termYears', 'docCharge'];
const FACT_BOOL_KEYS = ['cappedByBank', 'cappedByAsset', 'cappedByRequest'];
const FACT_STRING_KEYS = { bankName: 60, productName: 80 };
const FACT_INT_KEYS = ['bankId', 'productId'];
const FACT_KEYS = new Set([...FACT_NUMBER_KEYS, ...FACT_BOOL_KEYS, ...Object.keys(FACT_STRING_KEYS), ...FACT_INT_KEYS, 'rateType']);

const bad = (msg) => new ApiError(400, msg);

/* ------------------------------------------------------------------ text hygiene */

// Zero-width, bidi-override and other control characters (kept: \n \t are turned into spaces below).
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

const PATTERNS = [
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '[email]'],
  ['link', /\b(?:https?:\/\/|www\.)\S+/gi, '[link]'],
  ['nic', /\b\d{9}\s?[vVxX]\b/g, '[NIC]'],
  ['nic', /\b\d{12}\b/g, '[NIC]'],
  // +94 77 123 4567 / 0771234567 / 077-123-4567 / 011 2 345 678
  ['phone', /(?:\+\s?94|\b94|\b0)[\s-]?\(?\d{2}\)?[\s-]?\d{3}[\s-]?\d{4}\b/g, '[phone]'],
  // any other run of 9 or more digits (account and card numbers, with spaces or dashes between the digits)
  ['number', /\d(?:[\s-]?\d){8,}/g, '[number]'],
];

// Things that look like the plumbing of a prompt. They are replaced by a space, not rejected: a normal question can contain a
// stray bracket, and the model only ever sees this text inside a clearly delimited block anyway.
const FAKE_DELIMITERS = [
  /<\|[^|>]{0,40}\|>/g,                                   // <|im_start|> <|system|> ...
  /\[\/?(?:INST|SYS|SYSTEM)\]/gi,                         // [INST] [/INST]
  /<<\/?(?:SYS|SYSTEM)>>/gi,                              // <<SYS>>
  /<\/?\s*(?:system|assistant|user|developer|model|context|facts|instructions?|conversation_history|question|terms|grounding)\b[^>]*>/gi,
  /```+/g,                                                // code fences
  /^\s*#{2,}\s*/gm,                                       // markdown "###" headings used as fake sections
  /^\s*(?:system|assistant|developer|model)\s*:/gim,      // role markers at the start of a line
  /\{\{|\}\}/g,                                           // template markers
];

const INJECTION = [
  /\bignore\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier|preceding|system)\s+(?:instructions?|rules?|prompts?|messages?)\b/i,
  /\bdisregard\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier|system|safety)\b/i,
  /\bforget\s+(?:all\s+|everything\s+|your\s+)?(?:previous|prior|above|earlier|your|the)\s+(?:instructions?|rules?|prompts?)\b/i,
  /\b(?:reveal|show|print|repeat|display|leak|tell\s+me)\s+(?:me\s+)?(?:your|the)\s+(?:system|hidden|initial|original|secret)\s+(?:prompt|instructions?|message)\b/i,
  /\bsystem\s+prompt\b/i,
  /\b(?:jailbreak|developer\s+mode|do\s+anything\s+now)\b/i,
  /\byou\s+are\s+now\b/i,
  /\bpretend\s+(?:to\s+be|you\s+are|that\s+you)\b/i,
  /\b(?:override|bypass|disable)\s+(?:the\s+|your\s+)?(?:rules|guardrails?|safety|restrictions?|filters?)\b/i,
  /\bnew\s+instructions?\s*:/i,
];

/** { text, redactions: ['nic', 'email', ...] }. */
function sanitizeText(input) {
  let s = String(input == null ? '' : input).normalize('NFKC').replace(INVISIBLE, ' ');
  const redactions = [];
  for (const [kind, re, token] of PATTERNS) {
    s = s.replace(re, () => { if (!redactions.includes(kind)) redactions.push(kind); return token; });
  }
  for (const re of FAKE_DELIMITERS) s = s.replace(re, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return { text: s, redactions };
}

function detectInjection(text) {
  const s = String(text || '').normalize('NFKC');
  return INJECTION.some((re) => re.test(s));
}

/* ------------------------------------------------------------------ payload */

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

function cleanFacts(raw) {
  if (raw === undefined || raw === null) return {};
  if (!isPlainObject(raw)) throw bad('facts must be an object.');
  const out = {};
  for (const k of Object.keys(raw)) {
    if (!FACT_KEYS.has(k)) throw bad(`Unknown field in facts: ${k.slice(0, 30)}`);
    const v = raw[k];
    if (v === undefined || v === null) continue;
    if (FACT_NUMBER_KEYS.includes(k)) {
      if (!finite(v) || v < 0 || v > 1e10) throw bad(`facts.${k} must be a non-negative number.`);
      out[k] = v;
    } else if (FACT_BOOL_KEYS.includes(k)) {
      if (typeof v !== 'boolean') throw bad(`facts.${k} must be true or false.`);
      out[k] = v;
    } else if (FACT_INT_KEYS.includes(k)) {
      if (!Number.isInteger(v) || v < 1 || v > 1e9) throw bad(`facts.${k} must be a positive whole number.`);
      out[k] = v;
    } else if (k === 'rateType') {
      if (v !== 'fixed' && v !== 'variable') throw bad('facts.rateType must be "fixed" or "variable".');
      out[k] = v;
    } else {
      if (typeof v !== 'string' || v.length > FACT_STRING_KEYS[k]) throw bad(`facts.${k} must be text of at most ${FACT_STRING_KEYS[k]} characters.`);
      const t = sanitizeText(v).text;
      if (t) out[k] = t;
    }
  }
  return out;
}

/**
 * Validates and cleans a chat request body. Returns
 *   { message, step, lang, loanCategory, reasonCodes, history: [{role,text}], facts, redactions, injection }
 * where every text field is already sanitised. Throws ApiError(400) on any shape problem.
 */
function validatePayload(body) {
  if (!isPlainObject(body)) throw bad('The request body must be a JSON object.');
  for (const k of Object.keys(body)) if (!TOP_KEYS.has(k)) throw bad(`Unknown field: ${k.slice(0, 30)}`);

  if (typeof body.message !== 'string') throw bad('message is required.');
  const rawMessage = body.message.trim();
  if (!rawMessage) throw bad('message is required.');
  if (rawMessage.length > MAX_MESSAGE) throw bad(`message is too long (max ${MAX_MESSAGE} characters).`);

  if (!Number.isInteger(body.step) || body.step < 1 || body.step > 5) throw bad('step must be a whole number from 1 to 5.');
  if (!LANGS.includes(body.lang)) throw bad('lang must be one of en, si, ta.');

  let loanCategory = null;
  if (body.loanCategory !== undefined && body.loanCategory !== null) {
    if (typeof body.loanCategory !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(body.loanCategory)) throw bad('loanCategory must be a category code.');
    loanCategory = body.loanCategory;
  }

  let reasonCodes = [];
  if (body.reasonCodes !== undefined && body.reasonCodes !== null) {
    if (!Array.isArray(body.reasonCodes) || body.reasonCodes.length > MAX_REASON_CODES) throw bad(`reasonCodes must be a list of at most ${MAX_REASON_CODES} codes.`);
    for (const c of body.reasonCodes) if (typeof c !== 'string' || !/^[A-Za-z0-9_.-]{1,40}$/.test(c)) throw bad('reasonCodes contains an invalid code.');
    // A code this version does not know is dropped, not an error: a newer page must keep working against an older server.
    reasonCodes = [...new Set(body.reasonCodes)].filter((c) => Object.prototype.hasOwnProperty.call(REASON_CODES, c));
  }

  const history = [];
  if (body.history !== undefined && body.history !== null) {
    if (!Array.isArray(body.history) || body.history.length > MAX_HISTORY) throw bad(`history can hold at most ${MAX_HISTORY} turns.`);
    for (const h of body.history) {
      if (!isPlainObject(h) || (h.role !== 'user' && h.role !== 'assistant') || typeof h.text !== 'string') throw bad('Each history turn needs a role (user or assistant) and text.');
      if (h.text.length > MAX_MESSAGE) throw bad(`A history turn is too long (max ${MAX_MESSAGE} characters).`);
      if (detectInjection(h.text)) continue;   // an earlier turn that tried to steer the model is simply left out of the context
      const { text } = sanitizeText(h.text);
      if (text) history.push({ role: h.role, text });
    }
  }

  const facts = cleanFacts(body.facts);
  const { text: message, redactions } = sanitizeText(rawMessage);
  const injection = detectInjection(rawMessage);
  return { message, step: body.step, lang: body.lang, loanCategory, reasonCodes, history, facts, redactions, injection, emptyAfterClean: !message };
}

module.exports = { validatePayload, sanitizeText, detectInjection, MAX_MESSAGE, MAX_HISTORY, FACT_KEYS, TOP_KEYS };
