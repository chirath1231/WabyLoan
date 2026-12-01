/**
 * src/controllers/chatController.js
 *
 *   GET  /api/chat/suggestions?step=3&lang=si  chips + their answers for a step (no model call) and a chat-session token
 *   POST /api/chat                              one question; JSON, or Server-Sent Events when Accept: text/event-stream
 *   GET  /api/chat/stats                        admin only: today's counters (no message text, no identifiers)
 *
 * The session key that "25 questions per session" is counted against is the applicant's unlock token when they have one (so it
 * follows the person across devices), otherwise the signed anonymous chat session issued by /suggestions.
 */
const { ApiError } = require('../middleware/errorHandler');
const { verifyUnlockToken } = require('../services/unlockService');
const chatSession = require('../services/chatSession');
const { validatePayload } = require('../services/chatSanitizer');
const { LANGS } = require('../data/chatKnowledge');
const { service: defaultService } = require('../services/chatService');
const { telemetry: defaultTelemetry } = require('../services/chatTelemetry');
const { quota: defaultQuota } = require('../middleware/chatQuota');

const CHUNK_WORDS = 3;
const CHUNK_DELAY_MS = 18;
const MAX_STREAM_MS = 900;

function sessionKeyFor(req) {
  const unlock = verifyUnlockToken(req.get('X-Unlock-Token'));
  if (unlock) return `lead:${unlock.leadId}`;
  const sid = chatSession.verify(req.get('X-Chat-Session'));
  return sid ? `s:${sid}` : null;
}

/** Splits an answer into small pieces for the stream (works for Sinhala/Tamil too: it splits on spaces, never inside a word). */
function chunkAnswer(text) {
  const words = String(text).split(/(\s+)/);
  const chunks = [];
  let cur = '';
  let n = 0;
  for (const w of words) {
    cur += w;
    if (w.trim()) n++;
    if (n >= CHUNK_WORDS) { chunks.push(cur); cur = ''; n = 0; }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

function createController(deps = {}) {
  const service = deps.service || defaultService;
  const telemetry = deps.telemetry || defaultTelemetry;
  const quota = deps.quota || defaultQuota;

  async function suggestions(req, res, next) {
    try {
      const step = Number(req.query.step);
      const lang = String(req.query.lang || 'en');
      if (!Number.isInteger(step) || step < 1 || step > 5) throw new ApiError(400, 'step must be a whole number from 1 to 5.');
      if (!LANGS.includes(lang)) throw new ApiError(400, 'lang must be one of en, si, ta.');
      const out = await service.suggestions({ step, lang });
      res.set('Cache-Control', 'no-store');
      res.json({ ...out, session: chatSession.issue().token });
    } catch (err) { next(err); }
  }

  async function chat(req, res, next) {
    try {
      const sessionKey = sessionKeyFor(req);
      if (!sessionKey) throw new ApiError(401, 'Please reopen the assistant to start a new chat session.', { code: 'chat_session_required' });
      const payload = validatePayload(req.body);
      let result;
      try {
        result = await service.handle({ payload, ip: req.ip, sessionKey });
      } catch (err) {
        if (err instanceof ApiError && err.statusCode === 429 && err.details && err.details.retryAfterSec) res.set('Retry-After', String(err.details.retryAfterSec));
        throw err;
      }
      const body = { answer: result.answer, actions: result.actions, source: result.source, kbVersion: result.kbVersion };
      if (result.topicId) body.topicId = result.topicId;
      if (result.refusalReason) body.refusalReason = result.refusalReason;
      res.set('Cache-Control', 'no-store');

      if (!/text\/event-stream/i.test(req.get('Accept') || '')) return res.json(body);

      // The answer is already validated; what is streamed is the finished text in small pieces, so a figure the guard would
      // have refused can never appear on screen even for a moment.
      res.status(200).set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      if (res.flushHeaders) res.flushHeaders();
      let closed = false;
      req.on('close', () => { closed = true; });
      const chunks = chunkAnswer(body.answer);
      const delay = Math.min(CHUNK_DELAY_MS, Math.floor(MAX_STREAM_MS / Math.max(1, chunks.length)));
      for (const c of chunks) {
        if (closed) return res.end();
        res.write(`event: chunk\ndata: ${JSON.stringify({ text: c })}\n\n`);
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      }
      if (!closed) res.write(`event: done\ndata: ${JSON.stringify(body)}\n\n`);
      return res.end();
    } catch (err) { return next(err); }
  }

  async function stats(req, res, next) {
    try {
      res.json({ telemetry: telemetry.snapshot(), quota: await quota._state() });   // await: the shared (PostgreSQL) quota is async
    } catch (err) { next(err); }
  }

  return { suggestions, chat, stats };
}

module.exports = { ...createController(), createController, chunkAnswer };
