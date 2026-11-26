const { ApiError } = require('../middleware/errorHandler');

// Current stable flagship Gemini model as of this writing (Sept 2026) — verify
// this is still current before deploying, since Google's model lineup moves
// fast enough that this could be superseded by the time this actually ships.
// gemini-3.5-flash-lite is a cheaper, faster alternative worth considering if
// OCR call volume becomes a real cost concern; gemini-3.8-flash is used here
// for its stronger vision accuracy, which matters more for a document that
// feeds directly into a lending decision.
const GEMINI_MODEL = 'gemini-3.8-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

// Bounds this endpoint's own outbound call — without this, a hung upstream
// request would leave the client waiting indefinitely instead of falling
// back to the demo simulation within a reasonable time.
const GEMINI_TIMEOUT_MS = 25000;

// Mirrors this app's own internal payslip item shape (state.payslip.items —
// { label, amount, type: 'earning'|'deduction', fixed }) directly, so the
// extracted result can populate the existing Step 3 rendering/calculation
// code with minimal translation, rather than inventing a separate response
// shape that then needs its own adapter.
const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    employeeName: { type: 'string', nullable: true },
    employerName: { type: 'string', nullable: true },
    designation: { type: 'string', nullable: true },
    payPeriod: { type: 'string', nullable: true },
    basicSalary: { type: 'number', nullable: true },
    monthlyOT: { type: 'number', nullable: true },
    otherIncome: { type: 'number', nullable: true },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          amount: { type: 'number' },
          type: { type: 'string', enum: ['earning', 'deduction'] },
          fixed: { type: 'boolean' },
        },
        required: ['label', 'amount', 'type', 'fixed'],
      },
    },
  },
  required: ['basicSalary', 'items'],
};

const EXTRACTION_PROMPT = `You are extracting structured data from a photo or scan of a Sri Lankan monthly payslip. Read every line item visible on the document and return ONLY a single JSON object matching the required schema — no markdown, no code fences, no explanation before or after it.

Field guidance:
- employeeName, employerName, designation, payPeriod: read directly from the payslip header. If a field is genuinely not visible on the document, return null for it — never guess or invent a plausible-looking value.
- basicSalary: the base/basic salary line only, as a plain number (no currency symbol, no "Rs.", no thousands separators like commas).
- items: every OTHER line on the payslip that isn't the basic salary — allowances AND deductions together, one entry per line. For each:
  - "label": the line's own name as printed (e.g. "Transport Allowance", "EPF (Employee 8%)").
  - "amount": the value as a plain number, no currency symbol or commas.
  - "type": "earning" if it adds to income (allowances, bonuses, overtime pay shown as its own line), "deduction" if it's subtracted (EPF, APIT/tax, loan repayments, welfare/society dues).
  - "fixed": true if this is a fixed, mandatory, or statutory item that recurs every month at the same or a formulaic amount (EPF, APIT, a fixed housing allowance) — false if it's variable, one-time, or discretionary (a one-time bonus, a variable overtime amount, an ad-hoc deduction).
- monthlyOT: if overtime pay appears as its own distinct earning line (commonly labelled "OT", "Overtime", "Night Shift Allowance", "Roster OT"), report its amount here as a plain number AND do not duplicate it inside items. If no OT line is present, return null — do not estimate.
- otherIncome: any income on the payslip that isn't the basic salary, a standard allowance, or OT (e.g. "Private Practice", "Channelling Income", commission, a rental/business income line specific to this employee) — as a plain number, or null if none is present. Do not duplicate this inside items either.

Sri Lankan payslip terminology you may encounter and should map correctly: EPF and ETF are retirement deductions; APIT (formerly PAYE) is income tax; common allowance names include Transport, Attendance, Distance, Cost of Living, and Performance Bonus; common deduction names besides EPF/APIT include Staff Loan, Welfare/Society Deduction, and Union Dues. Map whatever label actually appears on the document into the schema above — do not invent a category that isn't visible.

If the image is blurry, cropped, or doesn't appear to be a payslip at all, still return valid JSON with every field set to null and items as an empty array — never return an error message in place of the JSON.`;

async function extractPayslip(req, res, next) {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      // Distinct, checkable status the frontend uses to fall back to the demo
      // simulation silently — this isn't a broken deployment, just a Gemini
      // key that hasn't been configured yet (e.g. a local/staging environment).
      throw new ApiError(503, 'OCR extraction is not configured on this server.');
    }
    if (!req.file) {
      throw new ApiError(400, 'No payslip image was uploaded.');
    }

    const base64Image = req.file.buffer.toString('base64');
    const mimeType = req.file.mimetype;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

    let geminiResponse;
    try {
      geminiResponse = await fetch(GEMINI_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: EXTRACTION_PROMPT },
              { inline_data: { mime_type: mimeType, data: base64Image } },
            ],
          }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: RESPONSE_SCHEMA,
            temperature: 0.1,
          },
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }

    // req.file.buffer is never written to disk (multer memory storage) and
    // goes out of scope as soon as this function returns, so there's nothing
    // further to explicitly delete — it's simply never persisted anywhere.

    if (!geminiResponse.ok) {
      const errText = await geminiResponse.text().catch(() => '');
      console.error('[ocr] Gemini API error:', geminiResponse.status, errText.slice(0, 500));
      throw new ApiError(502, 'The payslip extraction service is temporarily unavailable.');
    }

    const geminiData = await geminiResponse.json();
    const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      console.error('[ocr] Gemini response missing expected text content:', JSON.stringify(geminiData).slice(0, 500));
      throw new ApiError(502, 'The payslip extraction service returned an unexpected response.');
    }

    let extracted;
    try {
      extracted = JSON.parse(rawText);
    } catch (parseErr) {
      console.error('[ocr] Failed to parse Gemini output as JSON:', rawText.slice(0, 500));
      throw new ApiError(502, 'Could not read the payslip extraction result.');
    }

    // Defensive shape check even with responseSchema enforced server-side by
    // Gemini — never trust a third-party API's output implicitly before it
    // reaches the eligibility calculation pipeline.
    if (typeof extracted !== 'object' || extracted === null || !Array.isArray(extracted.items)) {
      console.error('[ocr] Gemini output failed shape validation:', JSON.stringify(extracted).slice(0, 500));
      throw new ApiError(502, 'The payslip extraction result was not in the expected format.');
    }

    res.json({
      employeeName: extracted.employeeName ?? null,
      employerName: extracted.employerName ?? null,
      designation: extracted.designation ?? null,
      payPeriod: extracted.payPeriod ?? null,
      basicSalary: Number(extracted.basicSalary) || 0,
      monthlyOT: extracted.monthlyOT != null ? Number(extracted.monthlyOT) : null,
      otherIncome: extracted.otherIncome != null ? Number(extracted.otherIncome) : null,
      items: extracted.items
        .filter(i => i && typeof i.label === 'string' && (i.type === 'earning' || i.type === 'deduction'))
        .map(i => ({
          label: i.label,
          amount: Number(i.amount) || 0,
          type: i.type,
          fixed: !!i.fixed,
        })),
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      return next(new ApiError(504, 'The payslip extraction service took too long to respond.'));
    }
    next(err);
  }
}

module.exports = { extractPayslip };
