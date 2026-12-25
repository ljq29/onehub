import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../config/jwt.js';
import { getUserDao } from '../dao/index.js';
import { IUser } from '../types/index.js';
import { safeCompare } from './safeCompare.js';

// Salted password hashes change on password reset and account recreation.
export const getUserSessionVersion = (user: IUser): string =>
  createHash('sha256').update(`${user.username}\0${user.password}`).digest('hex');

export const DEFAULT_DASHBOARD_TOKEN_EXPIRY_DAYS = 30;

/**
 * Dashboard JWT lifetime in days, configured via JWT_EXPIRY_DAYS.
 * Defaults to 30 days when unset or not a positive integer.
 */
export const getDashboardTokenExpiryDays = (): number => {
  const raw = process.env.JWT_EXPIRY_DAYS?.trim();
  if (!raw) return DEFAULT_DASHBOARD_TOKEN_EXPIRY_DAYS;
  const days = Number(raw);
  if (!Number.isInteger(days) || days <= 0) {
    return DEFAULT_DASHBOARD_TOKEN_EXPIRY_DAYS;
  }
  return days;
};

export const getDashboardTokenExpirySeconds = (): number =>
  getDashboardTokenExpiryDays() * 24 * 60 * 60;

/** Signs the dashboard session token returned by every local sign-in method. */
export const signDashboardToken = (user: IUser): string =>
  jwt.sign(
    {
      user: {
        username: user.username,
        sessionVersion: getUserSessionVersion(user),
        suspendedAt: user.suspendedAt,
        isAdmin: user.isAdmin || false,
      },
    },
    JWT_SECRET,
    { expiresIn: getDashboardTokenExpirySeconds() },
  );

export const resolveUserSession = async (session: unknown): Promise<IUser | null> => {
  if (!session || typeof session !== 'object') return null;
  const { username, sessionVersion } = session as Record<string, unknown>;
  if (typeof username !== 'string' || typeof sessionVersion !== 'string') return null;
  const user = await getUserDao().findByUsername(username);
  return user &&
    !user.disabled &&
    user.password &&
    safeCompare(getUserSessionVersion(user), sessionVersion)
    ? user
    : null;
};

export const resolveJwtUser = async (token: string): Promise<IUser | null> => {
  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
  if (typeof payload !== 'object') return null;
  const user = await resolveUserSession(payload.user);
  return user && user.suspendedAt === payload.user.suspendedAt ? user : null;
};
