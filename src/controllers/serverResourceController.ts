import { Request, Response } from 'express';
import { getServersInfo } from '../services/mcpService.js';
import {
  collectServerResources,
  type ResourceRuntime,
  type ServerResourceInput,
} from '../services/serverResourceService.js';
import { UserContextService } from '../services/userContextService.js';
import { logger } from '../utils/logger.js';

export const getServerResources = async (req: Request, res: Response): Promise<void> => {
  try {
    const currentUser = UserContextService.getInstance().getCurrentUser();
    const servers = await getServersInfo(undefined, undefined, currentUser);
    const inputs: ServerResourceInput[] = servers.map((server) => {
      const config = server.config;
      const type = config?.type;
      const isRemote = Boolean(
        config?.url ||
          type === 'streamable-http' ||
          type === 'sse' ||
          type === 'openapi' ||
          type === 'graphql' ||
          server.requestScoped,
      );
      const runtimeMode = (server as { runtimeMode?: string }).runtimeMode;
      const runtime: ResourceRuntime = isRemote
        ? 'remote'
        : runtimeMode === 'shared'
          ? 'shared'
          : server.sandboxed === true
            ? 'sandbox'
            : 'local';
      return {
        name: server.name,
        runtime,
        online: server.status === 'connected',
      };
    });
    const force = req.query.refresh === 'true' || req.query.refresh === '1';
    const snapshot = await collectServerResources(inputs, { force });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: snapshot });
  } catch (error) {
    logger.error('Failed to collect server resources:', error);
    res.status(500).json({ success: false, message: 'Failed to collect server resources' });
  }
};
