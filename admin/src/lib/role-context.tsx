'use client';

import { createContext, useContext, useMemo } from 'react';
import { hasPermission, type Permission, type Role } from '@sirlawglobal/contracts';
import { useStaffAuth } from '@/lib/auth';

interface RoleContextValue {
  /** The signed-in staff member's role, from the server. */
  role: Role;
  can: (permission: Permission) => boolean;
}

const RoleContext = createContext<RoleContextValue | null>(null);

/**
 * Role and permissions for UI shaping (menu items, buttons). The role is the one the API returned for the signed-in
 * account. While signed out it falls back to the least-privileged role, so nothing sensitive can flash on screen.
 */
export function RoleProvider({ children }: { children: React.ReactNode }) {
  const { user } = useStaffAuth();
  const role: Role = user?.role ?? 'DELIVERY_PERSONNEL';
  const value = useMemo<RoleContextValue>(() => ({ role, can: (p) => hasPermission(role, p) }), [role]);
  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}

export function useRole(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) throw new Error('useRole must be used within RoleProvider');
  return ctx;
}
