import { Link } from 'react-router-dom';
import { Avatar, Icon } from './ui';
import { formatLKR, formatRate, initials } from '../lib/format';

/** The Figma "Loan Offer Card" (Type = Best match | Standard). */
export function OfferCard({ offer, best, savings, to }) {
  return (
    <article className={`offer ${best ? 'offer--best' : ''}`}>
      {best && (
        <div className="offer__badges">
          <span className="pill-green"><Icon name="icon-star-white" size={12} /> Best match</span>
          {savings > 0 && <span>Save {formatLKR(savings)}</span>}
        </div>
      )}
      <div className="offer__head">
        <Avatar logoUrl={offer.bankLogoUrl} initials={initials(offer.bankName)} />
        <div className="offer__lender">
          <strong>{offer.bankName}</strong>
          <span title={offer.productName}>{offer.productName}</span>
        </div>
        <div className="offer__rate">
          <small>Interest rate</small>
          <strong>{formatRate(offer.rate)}</strong>
        </div>
      </div>
      <div className="offer__stats">
        <div><small>Monthly EMI</small><strong>{formatLKR(offer.monthlyEmi)}</strong></div>
        <div><small>Fees</small><strong>{formatLKR(offer.fees)}</strong></div>
        <div><small>Total repayable</small><strong className="total">{formatLKR(offer.totalRepayable)}</strong></div>
      </div>
      {(offer.partial || offer.promotional || offer.isPreferredEmployer || offer.schemeApplied) && (
        <div className="offer__flags">
          {offer.partial && <span className="pill-grey">Lends up to {formatLKR(offer.maxLoan)}</span>}
          {offer.promotional && <span className="pill-blue">Promotional rate</span>}
          {offer.isPreferredEmployer && <span className="pill-blue">Preferred employer</span>}
          {offer.schemeApplied && <span className="pill-blue">Professional rate</span>}
        </div>
      )}
      <Link to={to} className="offer__link">View cost breakdown <Icon name="icon-chevron-right" size={16} /></Link>
    </article>
  );
}

export function LockedOfferCard({ offer }) {
  return (
    <div className="offer offer--locked">
      <Avatar logoUrl={offer.bankLogoUrl} initials={initials(offer.bankName)} />
      <div className="offer__lender">
        <strong style={{ color: 'var(--ink)' }}>{offer.bankName}</strong>
        <span>Offer hidden · verify your phone to see it</span>
      </div>
      <Icon name="icon-lock" size={16} />
    </div>
  );
}
