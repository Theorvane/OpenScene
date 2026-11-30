import { useState, type ReactElement, type ReactNode } from 'react';

import { TimingCommitField, type TimingCommitFieldProps } from './workbench/TimingCommitField';

type PropertyGroupProps = {
  readonly title: string;
  readonly children: ReactNode;
  readonly defaultExpanded?: boolean;
  readonly onReset?: () => void;
};

/* Collapsible property group: hairline separators, xs medium title, −/+ toggle. */
export function PropertyGroup({ title, children, defaultExpanded = true, onReset }: PropertyGroupProps): ReactElement {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);

  return (
    <div className="property-group">
      <div className="property-group__heading">
      <button
        className="property-group__header"
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((expanded) => !expanded)}
      >
        <span className={`property-group__title${isExpanded ? ' property-group__title--expanded' : ''}`}>{title}</span>
        <span aria-hidden="true" className="property-group__toggle">{isExpanded ? '−' : '+'}</span>
      </button>
      {onReset && <button type="button" className="property-group__reset" aria-label={`Reset ${title.toLowerCase()}`} onClick={onReset}>Reset</button>}
      </div>
      {isExpanded && <div className="property-group__body">{children}</div>}
    </div>
  );
}
export function TimingInput(props: TimingCommitFieldProps): ReactElement {
  return <TimingCommitField {...props} />;
}

type PropertyRowProps = {
  readonly label: string;
  readonly children: ReactNode;
};

/* Label/value property row: muted caption label left, value right. */
export function PropertyRow({ label, children }: PropertyRowProps): ReactElement {
  return (
    <div className="property-row">
      <span className="property-row__label">{label}</span>
      <div className="property-row__value">{children}</div>
    </div>
  );
}
