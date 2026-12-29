import { createContext, useContext } from 'react';
import type { Sharing } from './project-api';

// Transfer and portal links read the host status without importing its desktop editor.
export const SharingContext = createContext<{
  status: Sharing | null;
  error: string;
  open: () => void;
} | null>(null);

export const useSharingStatus = () => useContext(SharingContext)?.status;
export function useVerifiedSharingStatus() {
  const context = useContext(SharingContext);
  return context?.error ? null : context?.status;
}
