export const PROJECT_BRAND_STYLE_MAX_LENGTH = 4000;

export function parseProjectBrandStyle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const style = value.trim();
  return style.length > 0 && style.length <= PROJECT_BRAND_STYLE_MAX_LENGTH ? style : null;
}

export type ProjectType = 'editing' | 'generation';
/** Absence is the legacy mixed project, never inferred from its assets. */
export function parseProjectType(value: unknown): ProjectType | undefined | null {
  return value === undefined ? undefined : value === 'editing' || value === 'generation' ? value : null;
}
