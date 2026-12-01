import { useEffect, useState } from 'react';
import { ICONS } from '../lib/icons';
import { formatNumber, parseMoney } from '../lib/format';

/** One Figma icon at its design size. */
export function Icon({ name, size = 16, alt = '' }) {
  return <img src={ICONS[name]} width={size} height={size} alt={alt} aria-hidden={alt ? undefined : true} />;
}

export function Field({ label, hint, htmlFor, children, error }) {
  return (
    <div className="field">
      {(label || hint) && (
        <div className="field__head">
          {label && (htmlFor ? <label className="field__label" htmlFor={htmlFor}>{label}</label> : <span className="field__label">{label}</span>)}
          {hint && <span className="field__hint">{hint}</span>}
        </div>
      )}
      {children}
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

/** Money input with an LKR prefix; shows thousands separators and reports a plain number. */
export function MoneyInput({ id, value, onChange, placeholder = '0', ariaLabel }) {
  const [text, setText] = useState(value ? formatNumber(value) : '');
  useEffect(() => {
    if (parseMoney(text) !== (Number(value) || 0)) setText(value ? formatNumber(value) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="input">
      <span className="input__prefix">LKR</span>
      <input
        id={id}
        inputMode="numeric"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={text}
        onChange={(e) => {
          const n = parseMoney(e.target.value);
          setText(e.target.value === '' ? '' : formatNumber(n));
          onChange(n);
        }}
      />
    </div>
  );
}

export function NumberInput({ id, value, onChange, suffix, min, max, placeholder, ariaLabel }) {
  return (
    <div className="input">
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        placeholder={placeholder}
        aria-label={ariaLabel}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
      />
      {suffix && <span className="input__suffix">{suffix}</span>}
    </div>
  );
}

export function Chip({ selected, onClick, children, disabled, title }) {
  return (
    <button type="button" className="chip" aria-pressed={!!selected} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  );
}

export function Switch({ checked, onChange, label }) {
  return <button type="button" role="switch" className="switch" aria-checked={!!checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function ToggleCard({ title, description, checked, onChange, children }) {
  return (
    <div className="toggle-card">
      <div className="toggle-card__head">
        <div className="toggle-card__text">
          <span className="toggle-card__title">{title}</span>
          <span className="toggle-card__desc">{description}</span>
        </div>
        <Switch checked={checked} onChange={onChange} label={title} />
      </div>
      {checked && children}
    </div>
  );
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={15} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

const NOTE_ICON = { blue: 'icon-info-blue', green: 'icon-shield-green-16', amber: 'icon-info-amber-16', red: 'icon-info-amber-16' };
export function Note({ tone = 'blue', icon, children }) {
  return (
    <div className={`note note--${tone}`} role={tone === 'red' ? 'alert' : undefined}>
      <Icon name={icon || NOTE_ICON[tone]} size={16} />
      <p>{children}</p>
    </div>
  );
}

export function Spinner({ label = 'Loading' }) {
  return <div className="spinner" role="status" aria-label={label} />;
}

export function Avatar({ name, logoUrl, initials }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className="avatar" aria-hidden="true">
      {logoUrl && !broken ? <img src={logoUrl} alt="" onError={() => setBroken(true)} /> : initials}
    </span>
  );
}
