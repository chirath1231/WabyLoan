import { Link } from 'react-router-dom';
import { Avatar, Icon } from './ui';
import { formatDate, formatLKR, formatRate, initials, rateTypeLabel } from '../lib/format';

/**
 * The Figma "Loan Offer Card" (Type = Best match | Standard), with the comparison tools: FIXED / VARIABLE badge,
 * rates-effective date, "+ Compare", "Loan Report" and "Check Full Details".
 */
export function OfferCard({ offer, best, savings, to, compared, compareDisabled, onCompare, onDetails, onReport }) {
  const typeLabel = rateTypeLabel(offer.rateType);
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
          {typeLabel && (
            <span className={`rate-badge rate-badge--${offer.rateType}`}
              title={offer.rateType === 'fixed' ? 'The rate stays the same for the whole term.' : offer.rateType === 'variable' ? 'The rate can move with market rates during the term.' : 'Interest is charged on the original amount for the whole term.'}>
              {typeLabel}
            </span>
          )}
        </div>
      </div>
      <div className="offer__stats">
        <div><small>Monthly EMI</small><strong>{formatLKR(offer.monthlyEmi)}</strong></div>
        <div><small>Fees</small><strong>{formatLKR(offer.fees)}</strong></div>
        <div><small>Total repayable</small><strong className="total">{formatLKR(offer.totalRepayable)}</strong></div>
      </div>
      {(offer.ratesEffectiveDate || offer.alsoAvailable) && (
        <div className="offer__meta">
          {offer.ratesEffectiveDate && <span><i className="dot" /> Rates effective: {formatDate(offer.ratesEffectiveDate)}</span>}
          {offer.alsoAvailable && <span>Also available: {offer.alsoAvailable.type} {offer.alsoAvailable.rate.toFixed(2)}%</span>}
        </div>
      )}
      {(offer.partial || offer.promotional || offer.isPreferredEmployer || offer.schemeApplied) && (
        <div className="offer__flags">
          {offer.partial && <span className="pill-amber" title="This bank's limit is below your target amount">Capped by bank limit · lends up to {formatLKR(offer.maxLoan)}</span>}
          {offer.promotional && <span className="pill-blue">Promotional rate</span>}
          {offer.isPreferredEmployer && <span className="pill-blue">Preferred employer</span>}
          {offer.schemeApplied && <span className="pill-violet">Professional rate</span>}
        </div>
      )}
      <Link to={to} className="offer__link">View cost breakdown <Icon name="icon-chevron-right" size={16} /></Link>
      <div className="offer__actions">
        <label className={`compare-check ${compareDisabled ? 'is-disabled' : ''}`} title={compareDisabled ? 'You can compare up to 3 offers' : undefined}>
          <input type="checkbox" checked={!!compared} disabled={compareDisabled} onChange={(e) => onCompare(e.target.checked)} />
          + Compare
        </label>
        <div className="offer__buttons">
          <button type="button" className="btn btn--secondary btn--sm" onClick={onReport}><Icon name="icon-doc" size={14} /> Loan Report</button>
          <button type="button" className="btn btn--primary btn--sm" onClick={onDetails}>Check Full Details</button>
        </div>
      </div>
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
