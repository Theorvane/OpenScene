export type ProviderAccount = { readonly id: string; readonly label: string; readonly active: boolean };
export type ProviderAccountAction =
  | { readonly kind: 'list' }
  | { readonly kind: 'add'; readonly label: string; readonly key: string }
  | { readonly kind: 'select' | 'remove'; readonly id: string };
