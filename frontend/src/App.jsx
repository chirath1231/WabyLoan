import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useApplication } from './context/ApplicationContext';
import LandingPage from './pages/LandingPage';
import AuthPage from './pages/AuthPage';
import AboutYouStep from './pages/eligibility/AboutYouStep';
import IncomeStep from './pages/eligibility/IncomeStep';
import LoanDetailsStep from './pages/eligibility/LoanDetailsStep';
import ResultsPage from './pages/ResultsPage';
import CostBreakdownPage from './pages/CostBreakdownPage';
import { incomeTotals } from './lib/loan';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

/** Sends someone who deep-links past a step back to the first step they haven't finished. */
function RequireStep({ step, children }) {
  const { app } = useApplication();
  if (step >= 2 && (!app.occupation || !app.sector)) return <Navigate to="/eligibility/about-you" replace />;
  if (step >= 3 && !(incomeTotals(app).gross > 0)) return <Navigate to="/eligibility/income" replace />;
  return children;
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/signin" element={<AuthPage mode="signin" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/eligibility" element={<Navigate to="/eligibility/about-you" replace />} />
        <Route path="/eligibility/about-you" element={<AboutYouStep />} />
        <Route path="/eligibility/income" element={<RequireStep step={2}><IncomeStep /></RequireStep>} />
        <Route path="/eligibility/loan-details" element={<RequireStep step={3}><LoanDetailsStep /></RequireStep>} />
        <Route path="/results" element={<RequireStep step={3}><ResultsPage /></RequireStep>} />
        <Route path="/results/:index" element={<RequireStep step={3}><CostBreakdownPage /></RequireStep>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
