import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';

/** Customer (website) account session. Staff use the separate admin console at /admin/. */
const AuthContext = createContext(null);
const KEY = 'waby.customer';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
function write(v) {
  try { v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY); } catch { /* storage blocked */ }
}

export function AuthProvider({ children }) {
  const [session, setSessionState] = useState(read);   // { token, customer }

  const setSession = useCallback((s) => { setSessionState(s); write(s); }, []);
  const signOut = useCallback(() => setSession(null), [setSession]);

  // Drop a stored session the server no longer accepts (expired, account removed).
  useEffect(() => {
    if (!session?.token) return;
    api.customerMe(session.token)
      .then(({ customer }) => setSession({ token: session.token, customer }))
      .catch((err) => { if (err.status === 401) setSession(null); });
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo(() => ({
    customer: session?.customer || null,
    token: session?.token || null,
    setSession,
    signOut,
  }), [session, setSession, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
