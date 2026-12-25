import type { Request, Response } from 'express';
import type { IUser } from '../types/index.js';
import type { ApiResponse } from '../types/index.js';
import {
  getPersonalSpace,
  updatePersonalSubscriptions,
  setPersonalSmartEnabled,
  createPersonalGroup,
  updatePersonalGroup,
  deletePersonalGroup,
  listPersonalServerEndpoints,
  testPersonalEndpoint,
  resolvePublicBaseUrl,
} from '../services/personalSpaceService.js';
import { getSystemConfigDao } from '../dao/index.js';

const getCurrentUser = (req: Request): IUser => {
  const user = (req as { user?: IUser }).user;
  if (!user) throw new Error('Unauthorized');
  return user;
};

const sendError = (res: Response, error: unknown, fallbackStatus = 400) => {
  const message = error instanceof Error ? error.message : 'Request failed';
  const status = message === 'Unauthorized' ? 401 : fallbackStatus;
  const body: ApiResponse = { success: false, message };
  res.status(status).json(body);
};

const withBaseUrl = async (req: Request): Promise<string> => {
  const systemConfig = await getSystemConfigDao().get();
  return resolvePublicBaseUrl(req, systemConfig);
};

export const getMySpaceHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const baseUrl = await withBaseUrl(req);
    const data = await getPersonalSpace(user, baseUrl);
    const body: ApiResponse = { success: true, data };
    res.json(body);
  } catch (error) {
    sendError(res, error, 500);
  }
};

export const updateMySubscriptionsHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const baseUrl = await withBaseUrl(req);
    const data = await updatePersonalSubscriptions(user, req.body?.serverNames, baseUrl);
    const body: ApiResponse = { success: true, data };
    res.json(body);
  } catch (error) {
    sendError(res, error, 400);
  }
};

export const updateMySmartHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const baseUrl = await withBaseUrl(req);
    const data = await setPersonalSmartEnabled(user, Boolean(req.body?.enabled), baseUrl);
    const body: ApiResponse = { success: true, data };
    res.json(body);
  } catch (error) {
    sendError(res, error, 400);
  }
};

export const createMyGroupHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const baseUrl = await withBaseUrl(req);
    const data = await createPersonalGroup(user, req.body || {}, baseUrl);
    const body: ApiResponse = { success: true, data };
    res.status(201).json(body);
  } catch (error) {
    sendError(res, error, 400);
  }
};

export const updateMyGroupHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const baseUrl = await withBaseUrl(req);
    const data = await updatePersonalGroup(user, String(req.params.id || ''), req.body || {}, baseUrl);
    if (!data) {
      res.status(404).json({ success: false, message: 'Group not found' } as ApiResponse);
      return;
    }
    const body: ApiResponse = { success: true, data };
    res.json(body);
  } catch (error) {
    sendError(res, error, 400);
  }
};

export const deleteMyGroupHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const ok = await deletePersonalGroup(user, String(req.params.id || ''), '');
    if (!ok) {
      res.status(400).json({ success: false, message: 'Group not found or cannot be deleted' } as ApiResponse);
      return;
    }
    const body: ApiResponse = { success: true, data: { deleted: true } };
    res.json(body);
  } catch (error) {
    sendError(res, error, 400);
  }
};

export const listMyServerEndpointsHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const baseUrl = await withBaseUrl(req);
    const data = await listPersonalServerEndpoints(user, baseUrl);
    const body: ApiResponse = { success: true, data };
    res.json(body);
  } catch (error) {
    sendError(res, error, 500);
  }
};

export const testMyEndpointHandler = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = getCurrentUser(req);
    const data = await testPersonalEndpoint(user, req.body || {});
    const body: ApiResponse = { success: true, data };
    res.json(body);
  } catch (error) {
    sendError(res, error, 400);
  }
};
