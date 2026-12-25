import jwt, { type JwtPayload } from 'jsonwebtoken';
import type { IUser } from '../../src/types/index.js';
import {
  getDashboardTokenExpiryDays,
  signDashboardToken,
} from '../../src/utils/userSession.js';

jest.mock('../../src/config/jwt.js', () => ({
  JWT_SECRET: 'test-jwt-secret-for-expiry-tests',
}));

jest.mock('../../src/dao/index.js', () => ({
  getUserDao: () => ({ findByUsername: jest.fn() }),
}));

const makeUser = (): IUser =>
  ({
    username: 'alice',
    password: 'hashed-password',
    isAdmin: true,
  }) as IUser;

const decodeToken = (token: string): JwtPayload => jwt.decode(token) as JwtPayload;

describe('dashboard token expiry days', () => {
  const original = process.env.JWT_EXPIRY_DAYS;

  afterEach(() => {
    if (original === undefined) delete process.env.JWT_EXPIRY_DAYS;
    else process.env.JWT_EXPIRY_DAYS = original;
  });

  it('defaults to 30 days when unset', () => {
    delete process.env.JWT_EXPIRY_DAYS;
    expect(getDashboardTokenExpiryDays()).toBe(30);
    const decoded = decodeToken(signDashboardToken(makeUser()));
    expect((decoded.exp as number) - (decoded.iat as number)).toBe(30 * 24 * 60 * 60);
  });

  it('uses JWT_EXPIRY_DAYS from environment', () => {
    process.env.JWT_EXPIRY_DAYS = '7';
    const decoded = decodeToken(signDashboardToken(makeUser()));
    expect((decoded.exp as number) - (decoded.iat as number)).toBe(7 * 24 * 60 * 60);
  });

  it('falls back to 30 days on invalid values', () => {
    for (const value of ['0', '-2', 'abc', '2.5']) {
      process.env.JWT_EXPIRY_DAYS = value;
      expect(getDashboardTokenExpiryDays()).toBe(30);
    }
  });
});
