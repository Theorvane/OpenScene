import { createContext, createElement, useContext, type ReactElement, type ReactNode } from 'react';

export const COMPACT_INSPECTOR_WORKSPACE_MAX_WIDTH = 1100;
export const COMPACT_INSPECTOR_WINDOW_MAX_WIDTH = 1120;

export function isCompactInspectorLayout(workspaceWidth: number, windowWidth: number): boolean {
  if (workspaceWidth <= 0) return false;
  return workspaceWidth <= COMPACT_INSPECTOR_WORKSPACE_MAX_WIDTH || windowWidth <= COMPACT_INSPECTOR_WINDOW_MAX_WIDTH;
}

export type CompactInspectorHostState = {
  readonly inspectorInRightSidebar: boolean;
  readonly toggleCompactInspector: () => void;
};

const DEFAULT_COMPACT_INSPECTOR_HOST: CompactInspectorHostState = {
  inspectorInRightSidebar: false,
  toggleCompactInspector: () => {}
};

const CompactInspectorHostContext = createContext<CompactInspectorHostState>(DEFAULT_COMPACT_INSPECTOR_HOST);

export function CompactInspectorHostProvider({
  value,
  children
}: {
  readonly value: CompactInspectorHostState;
  readonly children: ReactNode;
}): ReactElement {
  return createElement(CompactInspectorHostContext.Provider, { value }, children);
}

export function useCompactInspectorHost(): CompactInspectorHostState {
  return useContext(CompactInspectorHostContext);
}
