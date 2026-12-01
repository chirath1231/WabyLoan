/* Runtime feature flags read from "SystemSettings" by server-side code (not just the admin page).
 *
 * FeatureFlag_OfferGatingEnabled
 *   1 (default) -- visitors see the top offers and must verify (OTP / Google) to see the rest and to use the
 *                  applicant actions (Apply, report, email, callback). This is the behaviour before the flag existed.
 *   0           -- "anonymous mode": every visitor sees ALL offers, and the applicant actions work without a lead.
 *                  No lead is created or updated while it is 0.
 *
 * FAIL CLOSED: if the row is missing, the value is unreadable, or the database is unreachable, gating stays ON. A
 * failure must never silently open every offer to everyone.
 *
 * The value is cached for a short time so the gate does not query the database on every evaluate call. Saving
 * settings through the API clears the cache immediately (see masterDataController), so a toggle takes effect at
 * once on the server that handled it; any other instance picks it up within TTL_MS. */
const masterDataRepository = require('../repositories/masterDataRepository');

const TTL_MS = 30 * 1000;
let cache = null; // { value, at }

async function isOfferGatingEnabled() {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const settings = await masterDataRepository.getSystemSettings();
    const raw = settings.FeatureFlag_OfferGatingEnabled;
    const value = raw === undefined || raw === null ? true : !!raw; // row missing -> ON
    cache = { value, at: Date.now() };
    return value;
  } catch (err) {
    console.warn('[feature-flags] could not read FeatureFlag_OfferGatingEnabled -- keeping offer gating ON:', err.message);
    return true; // deliberately NOT cached, so the next request retries
  }
}

/* AI assistant (chat widget).
 *
 * FeatureFlag_ChatAssistantEnabled  1 = the widget and POST /api/chat are on. FAIL CLOSED the other way round from gating:
 *                                   a missing row, an unreadable value or an unreachable database means the assistant is OFF
 *                                   (an unavailable helper is harmless; an uncapped paid API is not).
 * ChatDailyCap                      optional live override of the global daily number of model turns (the env default is
 *                                   CHAT_DAILY_CAP). 0 / missing = use the env default.
 * OfficialWhatsAppNumber            +94XXXXXXXXX, shown as the widget's "Chat on WhatsApp" button; empty = no button.
 * DefaultRetirementAge / PensionMaxAge are read so the knowledge-pack answers quote the live values. */
let chatCache = null;
async function getChatSettings() {
  if (chatCache && Date.now() - chatCache.at < TTL_MS) return chatCache.value;
  try {
    const s = await masterDataRepository.getSystemSettings();
    const cap = Number(s.ChatDailyCap);
    const value = {
      enabled: s.FeatureFlag_ChatAssistantEnabled === true || s.FeatureFlag_ChatAssistantEnabled === 1,
      dailyCap: Number.isInteger(cap) && cap > 0 ? cap : null,
      whatsapp: typeof s.OfficialWhatsAppNumber === 'string' && /^\+94\d{9}$/.test(s.OfficialWhatsAppNumber.trim()) ? s.OfficialWhatsAppNumber.trim() : '',
      retirementAge: Number.isFinite(Number(s.DefaultRetirementAge)) ? Number(s.DefaultRetirementAge) : 60,
      pensionMaxAge: Number.isFinite(Number(s.PensionMaxAge)) ? Number(s.PensionMaxAge) : 80,
    };
    chatCache = { value, at: Date.now() };
    return value;
  } catch (err) {
    console.warn('[feature-flags] could not read the chat assistant settings -- assistant OFF:', err.message);
    return { enabled: false, dailyCap: null, whatsapp: '', retirementAge: 60, pensionMaxAge: 80 };   // deliberately NOT cached
  }
}

function invalidateFeatureFlagCache() { cache = null; chatCache = null; }

module.exports = { isOfferGatingEnabled, getChatSettings, invalidateFeatureFlagCache, TTL_MS };
