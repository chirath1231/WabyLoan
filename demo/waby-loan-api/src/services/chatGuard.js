/**
 * src/services/chatGuard.js
 *
 * The financial guardrail. A model's answer is never shown as it came back: it goes through validateModelOutput(), which
 *   1. checks the shape ({ answer, actions[] }) and strips anything that is not on the allow-list;
 *   2. finds every number in the answer and refuses the answer if a financial figure is not one the server itself supplied
 *      (facts the page sent, terms read from the database, or an amount the applicant typed and is being offered to recalculate);
 *   3. refuses promises of approval and "you should take this bank" advice, and links;
 *   4. rebuilds every action: the label always comes from here (never from the model), the payload is re-validated, and an
 *      amount is only kept when the APPLICANT typed it.
 * When anything fails the caller shows safeFallback() instead: a fixed sentence plus a button that re-runs the real engine.
 *
 * Numbers: a plain whole number of 12 or less (a step, "2 guarantors", "6 months") is always fine. Anything bigger, anything
 * with a currency marker, and any percentage must be in the supplied set (a bare 0% is also fine: "0% fee means no charge").
 */
const { ACTION_TYPES, isLang } = require('../data/chatKnowledge');

const MAX_ANSWER = 1200;
const MAX_ACTIONS = 2;

/* ------------------------------------------------------------------ digits and magnitude words */

const SINHALA_DIGITS = '෦෧෨෩෪෫෬෭෮෯';
const TAMIL_DIGITS = '௦௧௨௩௪௫௬௭௮௯';
function asciiDigits(s) {
  return String(s).replace(/[෦-෯]/g, (c) => String(SINHALA_DIGITS.indexOf(c)))
    .replace(/[௦-௯]/g, (c) => String(TAMIL_DIGITS.indexOf(c)));
}

const UNIT_MULT = {
  million: 1e6, mn: 1e6, m: 1e6, lakh: 1e5, lakhs: 1e5, lkh: 1e5, crore: 1e7, cr: 1e7, thousand: 1e3, k: 1e3,
  'මිලියන': 1e6, 'ලක්ෂ': 1e5, 'ලක්ෂය': 1e5, 'කෝටි': 1e7,
  'மில்லியன்': 1e6, 'இலட்சம்': 1e5, 'லட்சம்': 1e5, 'கோடி': 1e7,
};
const UNIT_RE = '(million|mn|lakhs?|lkh|crore|cr|thousand|k|m|මිලියන|ලක්ෂය?|කෝටි|மில்லியன்|இலட்சம்|லட்சம்|கோடி)';
// "2,000,000" / "2000000" / "11.5" / "2.5 million" / "20 lakh" / "2m" / "11.5%" / "11.5 percent"
const NUMBER_RE = new RegExp(`(?<![\\w.])(\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.(\\d+))?\\s*(?:${UNIT_RE}(?![A-Za-z])|(%|percent\\b|per\\s?cent\\b))?`, 'giu');

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
const WORD_AMOUNT_RE = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(one|two|three|four|five|six|seven|eight|nine))?\s+(million|lakhs?|crore|thousand|hundred\s+thousand)\b/gi;
// Magnitude words and big tens that, written out as words, are still figures ("two million", "fifty percent").
const NUMBER_WORD_RE = /\b(?:thousand|lakhs?|million|billion|crore)\b|\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)[\s-]*(?:one|two|three|four|five|six|seven|eight|nine)?\s*(?:percent|per\s?cent|rupees|lkr|years?|months?)\b/i;

const CURRENCY_BEFORE = /(?:lkr|rs\.?|රු\.?|ரூ\.?|රුපියල්|ரூபாய்|₨)\s*$/i;
const CURRENCY_AFTER = /^\s*(?:lkr|rupees?|රුපියල්|ரூபாய்|ரூ\b)/i;

/** [{ value, percent, money, index }] for every figure in a text. */
function extractNumbers(text) {
  const s = asciiDigits(String(text || ''));
  const out = [];
  let m;
  NUMBER_RE.lastIndex = 0;
  while ((m = NUMBER_RE.exec(s)) !== null) {
    const whole = m[1].replace(/,/g, '');
    let value = Number(m[2] !== undefined ? `${whole}.${m[2]}` : whole);
    const unit = m[3] ? m[3].toLowerCase() : null;
    const percent = !!m[4];
    if (unit && UNIT_MULT[unit]) value *= UNIT_MULT[unit];
    const before = s.slice(Math.max(0, m.index - 8), m.index);
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 12);
    const money = !!unit || CURRENCY_BEFORE.test(before) || CURRENCY_AFTER.test(after);
    out.push({ value, percent, money, index: m.index, raw: m[0] });
  }
  WORD_AMOUNT_RE.lastIndex = 0;
  while ((m = WORD_AMOUNT_RE.exec(s)) !== null) {
    const base = WORD_NUM[m[1].toLowerCase()] + (m[2] ? WORD_NUM[m[2].toLowerCase()] : 0);
    const u = m[3].toLowerCase().replace(/\s+/g, ' ');
    const mult = u === 'hundred thousand' ? 1e5 : UNIT_MULT[u] || 1;
    out.push({ value: base * mult, percent: false, money: true, index: m.index, raw: m[0] });
  }
  return out;
}

/** Amounts the applicant typed in their message (>= 50,000 or carrying a unit): "2 million", "20 lakh", "2,500,000". */
function parseAmounts(text) {
  const seen = new Set();
  const amounts = [];
  for (const n of extractNumbers(text)) {
    if (n.percent) continue;
    if (n.value >= 50000 || (n.money && n.value >= 1000)) {
      const v = Math.round(n.value);
      if (v <= 1e10 && !seen.has(v)) { seen.add(v); amounts.push(v); }
    }
  }
  return amounts;
}

/** Does this look like "do the maths for me"? (A question about how EMI works is conceptual and is NOT matched.) */
const CALC_INTENT = [
  /\b(?:calculate|compute|work\s+out|estimate)\b.{0,40}\b(?:emi|instal?lment|loan|payment|interest|eligib\w*|amount|cost|total)\b/i,
  /\bhow\s+much\s+(?:can|could|will|would|do|should|may)\s+(?:i|we)\s+(?:get|borrow|take|qualify|afford|pay|receive)\b/i,
  /\bwhat\s*(?:'s|is|will|would)\s+(?:my|the)\s+(?:emi|instal?lment|monthly\s+payment|max(?:imum)?\s+loan|interest)\b/i,
  /\bwhat\s+if\s+i\s+(?:take|borrow|ask|need|want|apply|got|get)\b/i,
  /\b(?:emi|instal?lment)\s+for\b/i,
  /\bhow\s+(?:much|many)\b.{0,30}\b(?:emi|interest|per\s+month|monthly)\b/i,
  /ගණනය\s*කර|கணக்கிட/i,
];
function looksLikeCalculation(text) {
  const s = asciiDigits(String(text || ''));
  return CALC_INTENT.some((re) => re.test(s));
}

/* ------------------------------------------------------------------ allowed numbers */

/** What kind of figure each fact is: a percentage, an amount of money, or a plain number. A figure written WITH a marker (a %,
 *  Rs / LKR, "million") must be in the matching set, so a "3 business days" in the terms can never excuse an invented "3%". */
const FACT_KIND = { rate: 'percent', maxLoan: 'money', uncappedMaxLoan: 'money', requestedAmount: 'money', emi: 'money', docCharge: 'money', termYears: 'plain' };

/** { percent, money, plain, grounding } sets built from the supplied facts and texts. */
function buildAllowed({ facts = {}, termsText = '', groundingText = '', extra = [] } = {}) {
  const A = { percent: new Set(), money: new Set(), plain: new Set(), grounding: new Set() };
  for (const [k, v] of Object.entries(facts)) if (typeof v === 'number' && Number.isFinite(v)) A[FACT_KIND[k] || 'plain'].add(round(v));
  for (const n of extractNumbers(termsText)) A[n.percent ? 'percent' : n.money ? 'money' : 'plain'].add(round(n.value));
  for (const n of extractNumbers(groundingText)) A.grounding.add(round(n.value));
  for (const v of extra) if (Number.isFinite(v)) A.money.add(round(v));
  return A;
}
const round = (v) => Math.round(v * 1000) / 1000;

/** The text with every figure the parser already handled blanked out (so "1.5 million" is judged as a number, not as the word "million"). */
function withoutNumbers(text) {
  let s = asciiDigits(String(text || ''));
  const spans = extractNumbers(s).sort((a, b) => b.index - a.index);
  for (const n of spans) s = `${s.slice(0, n.index)} ${s.slice(n.index + n.raw.length)}`;
  return s;
}

/** First figure in `text` that is not allowed, or null. `userAmounts` are only allowed when the answer carries a recalculate button. */
function findUnverifiedNumber(text, allowed, { userAmounts = [], allowUserAmounts = false } = {}) {
  const user = new Set(allowUserAmounts ? userAmounts.map(round) : []);
  for (const n of extractNumbers(text)) {
    const v = round(n.value);
    if (n.percent) { if (v === 0 || allowed.percent.has(v) || user.has(v)) continue; return n; }
    if (n.money) { if (allowed.money.has(v) || user.has(v)) continue; return n; }
    if (Number.isInteger(n.value) && n.value >= 0 && n.value <= 12) continue;
    if (allowed.percent.has(v) || allowed.money.has(v) || allowed.plain.has(v) || allowed.grounding.has(v) || user.has(v)) continue;
    return n;
  }
  // Magnitude words that were NOT part of a parsed figure ("two million" is caught above; a stray "million" here is a figure in words).
  if (NUMBER_WORD_RE.test(withoutNumbers(text)) && !allowUserAmounts) return { raw: 'number word', value: NaN };
  return null;
}

/* ------------------------------------------------------------------ promises, advice, links */

const PROMISES = [
  /\byou\s*(?:'ll|will|are\s+going\s+to|'re\s+going\s+to)\s+(?:definitely\s+|surely\s+|certainly\s+|for\s+sure\s+)?(?:be\s+)?(?:approved|eligible\s+for|get\s+(?:the|a|your|this)\s+loan|receive\s+(?:the|a|your)\s+loan)\b/i,
  /\b(?:definitely|certainly|surely|guaranteed?)\s+(?:be\s+)?(?:approved|get\b|eligible)/i,
  /\bguarantee[sd]?\b(?!\s*(?:fee|period))/i,                 // "Fixed Rate Guarantee" (a UI label) is removed before this runs
  /\b100\s*%\s*(?:approval|approved|sure|certain|safe)/i,
  /\b(?:approval|loan)\s+is\s+(?:certain|assured|guaranteed)\b/i,
  /\bno\s+risk\b|\brisk[-\s]free\b/i,
  /අනිවාර්යයෙන්ම\s*(?:ලැබේ|අනුමත)|සහතික\s*කරමි|சந்தேகமின்றி\s*கிடைக்கும்|உறுதியாகக்\s*கிடைக்கும்|கட்டாயம்\s*கிடைக்கும்/,
];
const ADVICE = [
  /\byou\s+should\s+(?:take|choose|pick|go\s+with|apply\s+(?:to|for|at)|select|borrow)\b/i,
  /\bi\s+(?:recommend|suggest|advise)\s+(?:you\s+)?(?:to\s+)?(?:take|choose|pick|go|apply|borrow|the\s+\w+\s+bank)\b/i,
  /\bthe\s+best\s+(?:bank|offer|choice)\s+for\s+you\s+is\b/i,
];
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|lk|net|org|io)\b/i;

/* ------------------------------------------------------------------ labels for actions (never taken from the model) */

const ACTION_LABELS = {
  recalculate: { en: 'Recalculate my loan', si: 'මගේ ණය නැවත ගණනය කරන්න', ta: 'என் கடனை மீண்டும் கணக்கிடு' },
  reupload_payslip: { en: 'Upload payslip again', si: 'වැටුප් පත්\u200dරය නැවත උඩුගත කරන්න', ta: 'சம்பளச் சீட்டை மீண்டும் பதிவேற்று' },
  open_whatsapp: { en: 'Chat on WhatsApp', si: 'WhatsApp හරහා කතා කරන්න', ta: 'WhatsApp-இல் அரட்டையடி' },
  goto_step: { en: 'Go to Step {step}', si: '{step} වන පියවරට යන්න', ta: 'படி {step}-க்குச் செல்' },
};
function labelFor(actionType, lang, payload) {
  const l = isLang(lang) ? lang : 'en';
  const tpl = ACTION_LABELS[actionType] && ACTION_LABELS[actionType][l];
  return tpl ? tpl.replace('{step}', payload && payload.step) : '';
}

const FALLBACK_TEXT = {
  en: 'I can explain how things work, but I do not give exact figures myself: every amount, rate and EMI comes from the eligibility engine. Use the button below to recalculate, or ask me how a part of the screen works.',
  si: 'දේවල් ක්\u200dරියා කරන ආකාරය මට පැහැදිලි කළ හැක, නමුත් නිශ්චිත අගයන් මා විසින්ම ලබා නොදෙමි: සෑම මුදලක්, පොලී අනුපාතයක් සහ EMI එකක්ම පැමිණෙන්නේ සුදුසුකම් එන්ජිමෙනි. නැවත ගණනය කිරීමට පහත බොත්තම භාවිත කරන්න, නැතහොත් තිරයේ යම් කොටසක් ක්\u200dරියා කරන ආකාරය මගෙන් අසන්න.',
  ta: 'விஷயங்கள் எப்படி இயங்குகின்றன என்பதை என்னால் விளக்க முடியும், ஆனால் துல்லியமான மதிப்புகளை நானே தரமாட்டேன்: ஒவ்வொரு தொகை, வட்டி விகிதம், EMI அனைத்தும் தகுதி இயந்திரத்திலிருந்து வருகின்றன. மீண்டும் கணக்கிட கீழே உள்ள பொத்தானைப் பயன்படுத்தவும், அல்லது திரையின் ஒரு பகுதி எப்படி இயங்குகிறது என்று என்னிடம் கேளுங்கள்.',
};
const INJECTION_TEXT = {
  en: 'I can only help with questions about using Waby Loan. Ask me about the step you are on, or tap one of the suggestions.',
  si: 'මට උදව් කළ හැක්කේ Waby Loan භාවිතය පිළිබඳ ප්\u200dරශ්නවලට පමණි. ඔබ සිටින පියවර ගැන මගෙන් අසන්න, නැතහොත් යෝජනාවලින් එකක් තට්ටු කරන්න.',
  ta: 'Waby Loan பயன்பாடு பற்றிய கேள்விகளுக்கு மட்டுமே என்னால் உதவ முடியும். நீங்கள் இருக்கும் படியைப் பற்றி என்னிடம் கேளுங்கள், அல்லது பரிந்துரைகளில் ஒன்றைத் தட்டவும்.',
};
const UNAVAILABLE_TEXT = {
  en: 'The assistant is not available right now. You can still tap one of the suggested questions, or chat with the team on WhatsApp.',
  si: 'සහායකයා දැනට නොමැත. ඔබට තවමත් යෝජිත ප්\u200dරශ්නවලින් එකක් තට්ටු කළ හැක, නැතහොත් WhatsApp හරහා කණ්ඩායම සමඟ කතා කළ හැක.',
  ta: 'உதவியாளர் இப்போது கிடைக்கவில்லை. நீங்கள் இன்னும் பரிந்துரைக்கப்பட்ட கேள்விகளில் ஒன்றைத் தட்டலாம், அல்லது WhatsApp-இல் குழுவுடன் அரட்டையடிக்கலாம்.',
};
const LIMIT_TEXT = {
  en: { burst: 'You are sending messages very quickly. Please wait a moment and try again.', daily: 'You have reached today\'s limit for assistant questions. The suggested questions still work, and you can chat with the team on WhatsApp.', session: 'You have reached today\'s limit for assistant questions. The suggested questions still work, and you can chat with the team on WhatsApp.', global: 'The assistant has reached its daily limit. The suggested questions still work, and you can chat with the team on WhatsApp.' },
  si: { burst: 'ඔබ පණිවිඩ ඉතා වේගයෙන් යවමින් සිටී. කරුණාකර මොහොතක් රැඳී නැවත උත්සාහ කරන්න.', daily: 'සහායකයාගෙන් අසන ප්\u200dරශ්න සඳහා අද දින සීමාවට ඔබ ළඟා වී ඇත. යෝජිත ප්\u200dරශ්න තවමත් ක්\u200dරියා කරයි, WhatsApp හරහා කණ්ඩායම සමඟද කතා කළ හැක.', session: 'සහායකයාගෙන් අසන ප්\u200dරශ්න සඳහා අද දින සීමාවට ඔබ ළඟා වී ඇත. යෝජිත ප්\u200dරශ්න තවමත් ක්\u200dරියා කරයි, WhatsApp හරහා කණ්ඩායම සමඟද කතා කළ හැක.', global: 'සහායකයා අද දින සීමාවට ළඟා වී ඇත. යෝජිත ප්\u200dරශ්න තවමත් ක්\u200dරියා කරයි, WhatsApp හරහා කණ්ඩායම සමඟද කතා කළ හැක.' },
  ta: { burst: 'நீங்கள் மிக வேகமாகச் செய்திகளை அனுப்புகிறீர்கள். சிறிது நேரம் காத்திருந்து மீண்டும் முயலவும்.', daily: 'உதவியாளரிடம் கேட்கும் கேள்விகளுக்கான இன்றைய வரம்பை எட்டிவிட்டீர்கள். பரிந்துரைக்கப்பட்ட கேள்விகள் இன்னும் வேலை செய்யும்; WhatsApp-இல் குழுவுடனும் அரட்டையடிக்கலாம்.', session: 'உதவியாளரிடம் கேட்கும் கேள்விகளுக்கான இன்றைய வரம்பை எட்டிவிட்டீர்கள். பரிந்துரைக்கப்பட்ட கேள்விகள் இன்னும் வேலை செய்யும்; WhatsApp-இல் குழுவுடனும் அரட்டையடிக்கலாம்.', global: 'உதவியாளர் இன்றைய வரம்பை எட்டிவிட்டார். பரிந்துரைக்கப்பட்ட கேள்விகள் இன்னும் வேலை செய்யும்; WhatsApp-இல் குழுவுடனும் அரட்டையடிக்கலாம்.' },
};

const L = (lang) => (isLang(lang) ? lang : 'en');
const fallbackText = (lang) => FALLBACK_TEXT[L(lang)];
const injectionText = (lang) => INJECTION_TEXT[L(lang)];
const unavailableText = (lang) => UNAVAILABLE_TEXT[L(lang)];
const limitText = (lang, reason) => (LIMIT_TEXT[L(lang)][reason] || LIMIT_TEXT[L(lang)].daily);

/** Builds a concrete action ({ label, actionType, payload }) after validating the payload; returns null if it is not allowed. */
function buildAction(actionType, payload, { lang, step, userAmounts = [], factAmount = null, whatsappAvailable = false } = {}) {
  if (!Object.prototype.hasOwnProperty.call(ACTION_TYPES, actionType)) return null;
  const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  if (actionType === 'goto_step') {
    const target = Number(p.step);
    if (!Number.isInteger(target) || target < 1 || target > 5) return null;
    return { label: labelFor('goto_step', lang, { step: target }), actionType, payload: { step: target } };
  }
  if (actionType === 'recalculate') {
    let amount = null;
    const a = Number(p.amount);
    if (Number.isFinite(a) && a > 0) {
      const r = Math.round(a);
      // Only an amount the APPLICANT supplied (typed in this message, or the one already on their slider) may travel in the action.
      if (userAmounts.map(Math.round).includes(r) || (factAmount && Math.round(factAmount) === r)) amount = r;
    }
    return { label: labelFor('recalculate', lang), actionType, payload: amount ? { amount } : {} };
  }
  if (actionType === 'reupload_payslip') return { label: labelFor(actionType, lang), actionType, payload: {} };
  if (actionType === 'open_whatsapp') return whatsappAvailable ? { label: labelFor(actionType, lang), actionType, payload: {} } : null;
  return null;
}

function dedupeActions(list) {
  const seen = new Set();
  const out = [];
  for (const a of list) {
    if (!a) continue;
    const key = `${a.actionType}:${JSON.stringify(a.payload)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
    if (out.length >= MAX_ACTIONS) break;
  }
  return out;
}

/** The fixed "I do not do the maths" answer plus the button that does (Recalculate on Steps 4 and 5; before that there are no offers to recalculate). */
function safeFallback({ lang, step, userAmounts = [], whatsappAvailable = false } = {}) {
  const actions = [];
  if (step >= 4) actions.push(buildAction('recalculate', userAmounts.length ? { amount: userAmounts[0] } : {}, { lang, step, userAmounts }));
  return { answer: fallbackText(lang), actions: dedupeActions(actions) };
}

/**
 * Validates a parsed model reply. Returns { ok: true, answer, actions } or { ok: false, reason }.
 * ctx: { lang, step, facts, termsText, groundingText, userAmounts, whatsappAvailable }
 */
function validateModelOutput(raw, ctx = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'shape' };
  if (typeof raw.answer !== 'string') return { ok: false, reason: 'shape' };
  const answer = raw.answer.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
  if (!answer) return { ok: false, reason: 'empty' };
  if (answer.length > MAX_ANSWER) return { ok: false, reason: 'too_long' };
  if (raw.actions !== undefined && raw.actions !== null && !Array.isArray(raw.actions)) return { ok: false, reason: 'shape' };

  const scan = answer.replace(/fixed\s+rate\s+guarantee/gi, '');
  if (LINK.test(scan)) return { ok: false, reason: 'link' };
  if (PROMISES.some((re) => re.test(scan))) return { ok: false, reason: 'promise' };
  if (ADVICE.some((re) => re.test(scan))) return { ok: false, reason: 'advice' };

  const userAmounts = ctx.userAmounts || [];
  const factAmount = ctx.facts && ctx.facts.requestedAmount ? ctx.facts.requestedAmount : null;
  const actions = dedupeActions((raw.actions || []).slice(0, 6).map((a) => (a && typeof a === 'object'
    ? buildAction(a.actionType, a.payload, { lang: ctx.lang, step: ctx.step, userAmounts, factAmount, whatsappAvailable: !!ctx.whatsappAvailable })
    : null)));

  const allowed = buildAllowed({ facts: ctx.facts || {}, termsText: ctx.termsText || '', groundingText: ctx.groundingText || '' });
  const hasRecalc = actions.some((a) => a.actionType === 'recalculate');
  const bad = findUnverifiedNumber(answer, allowed, { userAmounts, allowUserAmounts: hasRecalc });
  if (bad) return { ok: false, reason: 'unverified_number', detail: String(bad.raw).slice(0, 30) };
  return { ok: true, answer, actions };
}

module.exports = {
  extractNumbers, parseAmounts, looksLikeCalculation, buildAllowed, findUnverifiedNumber, validateModelOutput, buildAction, dedupeActions,
  safeFallback, fallbackText, injectionText, unavailableText, limitText, labelFor, asciiDigits,
  MAX_ANSWER, MAX_ACTIONS, ACTION_LABELS,
};
