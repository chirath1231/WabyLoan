import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useApplication } from '../context/ApplicationContext';
import { useAuth } from '../context/AuthContext';

export function Brand({ light }) {
  return (
    <Link to="/" className="brand" aria-label="WabyLoan home">
      <span className="brand__logo">W</span>
      <span className="brand__name" style={light ? { color: '#fff' } : undefined}>WabyLoan</span>
    </Link>
  );
}

/** Starts the eligibility flow with a loan type already chosen. */
export function useStartWith() {
  const { update } = useApplication();
  const navigate = useNavigate();
  return (loanCategory, extra = {}) => {
    if (loanCategory) update({ loanCategory, ...extra });
    navigate('/eligibility/about-you');
  };
}

export function Navbar() {
  const start = useStartWith();
  const { customer, signOut } = useAuth();
  const location = useLocation();
  return (
    <header className="navbar">
      <div className="container navbar__inner">
        <Brand />
        <nav className="navbar__links" aria-label="Loan types">
          <a href="/#rates" onClick={(e) => { e.preventDefault(); start('personal'); }}>Personal loans</a>
          <a href="/#rates" onClick={(e) => { e.preventDefault(); start('housing'); }}>Home loans</a>
          <a href="/#rates" onClick={(e) => { e.preventDefault(); start('vehicle'); }}>Vehicle loans</a>
          <a href="/#rates" onClick={(e) => { e.preventDefault(); start('business'); }}>Business loans</a>
          <a href="/#how-it-works">How it works</a>
        </nav>
        <div className="navbar__actions">
          {customer ? (
            <span className="account">
              <span className="account__name" title={customer.email}>Hi, {customer.fullName.split(' ')[0]}</span>
              <button type="button" className="account__out" onClick={signOut}>Sign out</button>
            </span>
          ) : (
            <Link className="signin" to="/signin" state={{ from: location.pathname }}>Sign in</Link>
          )}
          <button type="button" className="btn btn--primary btn--pill" onClick={() => start()}>Get started</button>
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer__top">
          <div>
            <Brand light />
            <p className="footer__about">Independent loan comparison. We rank every offer by the total cost you’ll actually pay.</p>
          </div>
          <div className="footer__cols">
            <div>
              <h4>Loans</h4>
              <Link to="/eligibility/about-you">Personal</Link>
              <Link to="/eligibility/about-you">Home</Link>
              <Link to="/eligibility/about-you">Vehicle</Link>
              <Link to="/eligibility/about-you">Education</Link>
              <Link to="/eligibility/about-you">Business</Link>
            </div>
            <div>
              <h4>Company</h4>
              <a href="/#how-it-works">About us</a>
              <a href="/#how-it-works">How we rank</a>
              <a href="/#">Careers</a>
              <a href="/#">Contact</a>
              <a href="/admin/">Staff login</a>
            </div>
            <div>
              <h4>Legal</h4>
              <a href="/#">Privacy</a>
              <a href="/#">Terms of use</a>
              <a href="/#">Disclosures</a>
            </div>
          </div>
        </div>
        <div className="footer__rule" />
        <p className="footer__legal">© {new Date().getFullYear()} WabyLoan. Rates shown are indicative and subject to lender approval.</p>
      </div>
    </footer>
  );
}
