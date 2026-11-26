/**
 * src/services/chatSession.js
 *
 * An anonymous chat session: a short-lived signed token handed out by GET /api/chat/suggestions and sent back as
 * X-Chat-Session. It exists only so "25 questions per session" has something to count against for visitors who have not
 * unlocked offers (so have no unlock token). It carries no identity and is signed with its own secret (typ 'chat'), so it can
 * never be used as an admin or unlock token and vice versa.
 *
 * CHAT_SESSION_SECRET unset -> a random per-process secret (sessions simply restart with the server; the widget asks for a new one).
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const SECRET = process.env.CHAT_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TTL = '24h';

function issue() {
  const sid = crypto.randomBytes(12).toString('hex');
  return { token: jwt.sign({ typ: 'chat', sid }, SECRET, { expiresIn: TTL, algorithm: 'HS256' }), sid };
}

/** The session id for a valid, unexpired chat token, otherwise null. */
function verify(token) {
  if (!token || typeof token !== 'string' || token.length > 600) return null;
  try {
    const p = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
    return p.typ === 'chat' && typeof p.sid === 'string' && /^[0-9a-f]{24}$/.test(p.sid) ? p.sid : null;
  } catch (e) { return null; }
}

module.exports = { issue, verify };
