import React from 'react';

export function Button({ variant = 'secondary', children, ...rest }) {
  return (
    <button type="button" data-ux-variant={variant} {...rest}>
      {children}
    </button>
  );
}

export function Link({ variant = 'quiet', href, children, ...rest }) {
  return (
    <a href={href} data-ux-variant={variant} {...rest}>
      {children}
    </a>
  );
}

export function StatusBadge({ variant = 'neutral', children, ...rest }) {
  return (
    <span role="status" data-ux-variant={variant} {...rest}>
      {children}
    </span>
  );
}

export function SegmentedControl({ variant = 'standard', options = [], value, onChange, ...rest }) {
  return (
    <div role="radiogroup" data-ux-variant={variant} {...rest}>
      {options.map((opt) => (
        <label key={opt}>
          <input
            type="radio"
            name="view-mode"
            value={opt}
            checked={value === opt}
            onChange={() => onChange?.(opt)}
          />
          {opt}
        </label>
      ))}
    </div>
  );
}

export function LegacyToolbarButton({ children, ...rest }) {
  return (
    <button type="button" {...rest}>
      {children}
    </button>
  );
}
