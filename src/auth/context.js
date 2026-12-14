import { createContext, useContext } from 'react';

export const AuthContext = createContext(null);

// { session, profile, status, signIn, signOut, refreshProfile, can }
// status: 'loading' | 'signed_out' | 'signed_in' | 'not_rostered'
export function useAuth() {
  return useContext(AuthContext);
}

export const ROLE_LABELS = {
  emt: 'EMT',
  fto: 'FTO',
  supervisor: 'Supervisor',
  admin: 'Admin',
  director: 'Director',
};
