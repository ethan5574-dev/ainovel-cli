import type { SelectHTMLAttributes } from 'react'

export interface SelectOption {
  value: string
  label: string
  description?: string
  disabled?: boolean
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'children'> {
  options: SelectOption[]
  placeholder?: string
  invalid?: boolean
}

/**
 * Shared accessible dropdown using native <select>.
 * Progressively enhances dropdown popup styling via CSS `appearance: base-select`
 * while preserving OS keyboard and screen-reader behavior everywhere.
 */
export function Select({
  options,
  placeholder,
  invalid,
  className = '',
  value,
  ...rest
}: SelectProps) {
  return (
    <span className={`ui-select-wrap ${invalid ? 'is-invalid' : ''} ${rest.disabled ? 'is-disabled' : ''} ${className}`.trim()}>
      <select
        {...rest}
        value={value}
        aria-invalid={invalid || undefined}
        className="ui-select"
      >
        {placeholder !== undefined && (
          <option value="" disabled={rest.required}>
            {placeholder}
          </option>
        )}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </option>
        ))}
      </select>
      <span className="ui-select-chevron" aria-hidden="true">
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2.5 4.5 6 8l3.5-3.5" />
        </svg>
      </span>
    </span>
  )
}
