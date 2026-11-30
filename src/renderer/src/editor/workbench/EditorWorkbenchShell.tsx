import type { CSSProperties, ReactElement, ReactNode } from 'react';

import './editorWorkbenchLayout.css';

export type EditorWorkbenchShellProps = {
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly labelledBy?: string;
  readonly header?: ReactNode;
  readonly auxiliary?: ReactNode;
  readonly left?: ReactNode;
  readonly leftSplitter?: ReactNode;
  readonly program?: ReactNode;
  readonly programSplitter?: ReactNode;
  readonly inspector?: ReactNode;
  readonly inspectorSplitter?: ReactNode;
  readonly floatingPanels?: ReactNode;
  readonly timeline?: ReactNode;
};

/**
 * OpenScene-owned editor workbench layout container.
 * Arranges the host-supplied dock, monitor, timeline, inspector, splitters, and floating panels
 * without holding any project or timeline authority of its own.
 */
export function EditorWorkbenchShell({
  className,
  style,
  labelledBy,
  header,
  auxiliary,
  left,
  leftSplitter,
  program,
  programSplitter,
  inspector,
  inspectorSplitter,
  floatingPanels,
  timeline
}: EditorWorkbenchShellProps): ReactElement {
  const rootClassName = className ? `os-editor-workbench ${className}` : 'os-editor-workbench';

  return (
    <div className={rootClassName} style={style} aria-labelledby={labelledBy}>
      <header className="os-editor-workbench__header">{header ?? null}</header>
      {auxiliary !== null && auxiliary !== undefined && (
        <div className="os-editor-workbench__auxiliary">{auxiliary}</div>
      )}
      {left !== null && left !== undefined && (
        <div className="os-editor-workbench__left">{left}</div>
      )}
      {leftSplitter}
      {program !== null && program !== undefined && (
        <div className="os-editor-workbench__program">{program}</div>
      )}
      {programSplitter}
      {timeline !== null && timeline !== undefined && (
        <div className="os-editor-workbench__timeline">{timeline}</div>
      )}
      {inspectorSplitter}
      {inspector !== null && inspector !== undefined && (
        <div className="os-editor-workbench__inspector">{inspector}</div>
      )}
      {floatingPanels}
    </div>
  );
}
