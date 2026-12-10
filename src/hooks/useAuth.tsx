/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, createContext, useContext, ReactNode } from 'react';
import {
  onAuthStateChanged,
  User,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  signInWithEmailAndPassword,
  updatePassword,
  sendPasswordResetEmail,
  initializeAuth,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
} from 'firebase/auth';
import { initializeApp, getApps } from 'firebase/app';
import { doc, onSnapshot, setDoc, updateDoc, getDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, OperationType, handleFirestoreError } from '@/src/firebase';
import { PermissionKey, UserProfile, UserRole } from '@/src/types';
import { ROLES } from '@/src/constants';
import { useCompanySettings } from './useCompanySettings';
import firebaseConfig from '../../firebase-applet-config.json';

export interface CreateEmployeePayload {
  displayName: string;
  email: string;
  username?: string;
  initialPassword: string;
  role: 'employee' | 'admin';
  mustChangePassword: boolean;
  permissions?: PermissionKey[];
}

interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  signIn: () => Promise<void>;
  signInWithEmail: (email: string, pass: string) => Promise<void>;
  signUpWithEmail: (email: string, pass: string) => Promise<void>;
  loginWithOperator: (username: string, pass: string) => Promise<void>;
  createEmployeeAccount: (payload: CreateEmployeePayload) => Promise<{ uid: string; email: string; authProviderCreated: boolean }>;
  completeFirstLoginPasswordChange: (newPassword: string) => Promise<void>;
  changeOwnPassword: (newPassword: string) => Promise<void>;
  resetPasswordByEmail: (emailOrUsername: string) => Promise<string>;
  logout: () => Promise<void>;
  hasPermission: (permission: PermissionKey) => boolean;
  isAdmin: boolean;
  isEmployee: boolean;
  isStaff: boolean;
  isClient: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const DEFAULT_STAFF_DOMAIN = 'vistosliberdade.com';

function resolveOperatorEmail(rawInput: string): string {
  const clean = rawInput.trim().toLowerCase();
  if (!clean) return '';
  return clean.includes('@')
    ? clean
    : `${clean.replace(/\s+/g, '')}@${DEFAULT_STAFF_DOMAIN}`;
}

function getSecondaryAuth() {
  const existing = getApps().find((a) => a.name === 'SecondaryEmployeeCreator');
  const secApp = existing || initializeApp(firebaseConfig, 'SecondaryEmployeeCreator');
  return initializeAuth(secApp, { persistence: inMemoryPersistence });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const { rolePermissions } = useCompanySettings();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (firebaseUser && !firebaseUser.isAnonymous) {
        setUser(firebaseUser);
      } else {
        setUser(null);
        setProfile(null);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;

    const userDocRef = doc(db, 'users', user.uid);

    const unsubscribe = onSnapshot(
      userDocRef,
      async (snapshot) => {
        if (snapshot.exists()) {
          const docData = snapshot.data() as UserProfile;
          const resolvedProfile = { ...docData, uid: snapshot.id };

          if (resolvedProfile.active === false) {
            await signOut(auth);
            setUser(null);
            setProfile(null);
            setLoading(false);
            return;
          }

          setProfile(resolvedProfile);
          setLoading(false);

          if (resolvedProfile.role === 'admin' || resolvedProfile.role === 'employee') {
            setDoc(
              doc(db, 'consultants', snapshot.id),
              {
                uid: snapshot.id,
                displayName: resolvedProfile.displayName || resolvedProfile.username || 'Consultor',
                role: resolvedProfile.role,
                specialty:
                  resolvedProfile.role === 'admin'
                    ? 'Direção & Consultoria'
                    : 'Consultor de Vistos & Viagens',
                active: true,
              },
              { merge: true }
            ).catch(() => {});
          }
        } else {
          const userEmail = (user.email || '').toLowerCase();
          const isVerifiedRootAdmin =
            userEmail === 'jhonkutxi@gmail.com' && user.emailVerified === true;

          const newProfile: UserProfile = {
            uid: user.uid,
            email: user.email || '',
            displayName: user.displayName || userEmail.split('@')[0] || 'Utilizador',
            photoURL: user.photoURL || '',
            role: (isVerifiedRootAdmin ? ROLES.ADMIN : ROLES.CLIENT) as UserRole,
            active: true,
            mustChangePassword: false,
            createdAt: new Date().toISOString(),
          };

          try {
            await setDoc(userDocRef, {
              ...newProfile,
              createdAt: serverTimestamp(),
            });
            setProfile(newProfile);
            setLoading(false);
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
          }
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
      }
    );

    return () => unsubscribe();
  }, [user]);

  const signIn = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error('Sign in error:', error);
    }
  };

  const signInWithEmail = async (email: string, pass: string) => {
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), pass);
      const userSnap = await getDoc(doc(db, 'users', cred.user.uid));
      if (userSnap.exists() && userSnap.data()?.active === false) {
        await signOut(auth);
        throw new Error('ACCOUNT_SUSPENDED');
      }
    } catch (error) {
      console.error('Email sign in error:', error);
      throw error;
    }
  };

  const signUpWithEmail = async (email: string, pass: string) => {
    try {
      await createUserWithEmailAndPassword(auth, email.trim().toLowerCase(), pass);
    } catch (error) {
      console.error('Email sign up error:', error);
      throw error;
    }
  };

  const loginWithOperator = async (usernameInput: string, passInput: string) => {
    const email = resolveOperatorEmail(usernameInput);
    if (!email || !passInput) {
      const err: any = new Error('Introduza o e-mail/utilizador e a palavra-passe.');
      err.code = 'auth/invalid-credential';
      throw err;
    }

    const cred = await signInWithEmailAndPassword(auth, email, passInput);
    const userSnap = await getDoc(doc(db, 'users', cred.user.uid));
    if (userSnap.exists() && userSnap.data()?.active === false) {
      await signOut(auth);
      throw new Error('ACCOUNT_SUSPENDED');
    }
  };

  const createEmployeeAccount = async (payload: CreateEmployeePayload) => {
    const cleanEmail = payload.email.trim().toLowerCase();
    const cleanUsername = (payload.username || cleanEmail.split('@')[0]).trim().toLowerCase();

    if (!payload.initialPassword || payload.initialPassword.length < 6) {
      throw new Error('A palavra-passe inicial deve ter pelo menos 6 caracteres.');
    }

    let uid = '';
    const secondaryAuth = getSecondaryAuth();
    try {
      const cred = await createUserWithEmailAndPassword(
        secondaryAuth,
        cleanEmail,
        payload.initialPassword
      );
      uid = cred.user.uid;
      await signOut(secondaryAuth);
    } catch (authErr: any) {
      if (authErr?.code === 'auth/email-already-in-use') {
        throw new Error('Já existe uma conta registada com este e-mail.');
      }
      if (authErr?.code === 'auth/operation-not-allowed') {
        throw new Error(
          'Ative o provedor E-mail/Palavra-passe na consola Firebase Authentication antes de criar contas de funcionários.'
        );
      }
      throw new Error(authErr?.message || 'Não foi possível criar a conta no Firebase Authentication.');
    }

    const newEmployeeProfile: UserProfile = {
      uid,
      email: cleanEmail,
      username: cleanUsername,
      displayName: payload.displayName.trim(),
      role: payload.role,
      active: true,
      mustChangePassword: payload.mustChangePassword,
      ...(payload.permissions ? { permissions: payload.permissions } : {}),
      createdAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'users', uid), {
        ...newEmployeeProfile,
        createdAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'consultants', uid), {
        uid,
        displayName: payload.displayName.trim(),
        role: payload.role,
        specialty: payload.role === 'admin' ? 'Direção & Consultoria' : 'Consultor de Vistos & Viagens',
        active: true,
        updatedAt: serverTimestamp(),
      });

      return { uid, email: cleanEmail, authProviderCreated: true };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${uid}`);
      throw error;
    }
  };

  const completeFirstLoginPasswordChange = async (newPassword: string) => {
    if (!profile || !auth.currentUser || auth.currentUser.isAnonymous) {
      throw new Error('Utilizador não autenticado.');
    }
    if (newPassword.length < 6) {
      throw new Error('A nova palavra-passe deve ter pelo menos 6 caracteres.');
    }

    try {
      await updatePassword(auth.currentUser, newPassword);
    } catch (err: any) {
      if (err?.code === 'auth/requires-recent-login') {
        throw new Error('Por segurança, saia e volte a entrar com a passe provisória antes de alterar.');
      }
      throw new Error('Não foi possível atualizar a palavra-passe na conta autenticada.');
    }

    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        mustChangePassword: false,
        updatedAt: serverTimestamp(),
      });

      setProfile({ ...profile, mustChangePassword: false });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${profile.uid}`);
    }
  };

  const changeOwnPassword = async (newPassword: string) => {
    await completeFirstLoginPasswordChange(newPassword);
  };

  const resetPasswordByEmail = async (emailOrUsername: string): Promise<string> => {
    const targetEmail = resolveOperatorEmail(emailOrUsername);
    if (!targetEmail) {
      throw new Error('Por favor, introduza o seu e-mail ou nome de utilizador.');
    }

    await sendPasswordResetEmail(auth, targetEmail);
    return targetEmail;
  };

  const logout = async () => {
    try {
      await signOut(auth);
      setUser(null);
      setProfile(null);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const hasPermission = (permission: PermissionKey): boolean => {
    if (!profile) return false;
    if (profile.active === false) return false;
    if (profile.role === ROLES.ADMIN) return true;
    if (Array.isArray(profile.permissions)) {
      return profile.permissions.includes(permission);
    }
    if (profile.role === ROLES.EMPLOYEE) {
      return rolePermissions.employee.includes(permission);
    }
    return rolePermissions.client.includes(permission);
  };

  const value: AuthContextType = {
    user,
    profile,
    loading,
    signIn,
    signInWithEmail,
    signUpWithEmail,
    loginWithOperator,
    createEmployeeAccount,
    completeFirstLoginPasswordChange,
    changeOwnPassword,
    resetPasswordByEmail,
    logout,
    hasPermission,
    isAdmin: profile?.role === ROLES.ADMIN,
    isEmployee: profile?.role === ROLES.EMPLOYEE || profile?.role === ROLES.ADMIN,
    isStaff: profile?.role === ROLES.EMPLOYEE || profile?.role === ROLES.ADMIN,
    isClient: profile?.role === ROLES.CLIENT,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
