import type { HTMLAttributes, ReactElement, ReactNode } from 'react';

import type { StatusTone } from '../appTypes';
import { classNames } from './classNames';

export type StatusCardProps = HTMLAttributes<HTMLDivElement> & {
  readonly children: ReactNode;
  readonly tone: StatusTone;
};

export function StatusCard({ children, className, tone, ...statusProps }: StatusCardProps): ReactElement {
  return (
    <div className={classNames('status-card', `status-card--${tone}`, className)} role="status" {...statusProps}>
      <svg className="status-card__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={tone === 'success' ? 'm5 12 4 4L19 6' : tone === 'danger' ? 'm6 6 12 12M18 6 6 18' : tone === 'warning' ? 'M12 3 2 21h20L12 3ZM12 9v4m0 4h.01' : 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 8v6m0-10h.01'} />
      </svg>
      <div className="status-card__content">{children}</div>
    </div>
  );
}
