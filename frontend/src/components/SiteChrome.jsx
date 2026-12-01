import { Link, useNavigate } from 'react-router-dom';
import { useApplication } from '../context/ApplicationContext';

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
          <a className="signin" href="/admin/">Sign in</a>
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
