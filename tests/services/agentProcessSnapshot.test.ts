import http from 'node:http';
import { AddressInfo } from 'node:net';
import { AgentStdioTransport } from '../../src/services/sandbox/agentStdioTransport.js';

describe('AgentStdioTransport.getProcessSnapshot', () => {
  it('queries the agent process list with bearer auth and returns only this process', async () => {
    let authHeader = '';
    const server = http.createServer((req, res) => {
      authHeader = String(req.headers.authorization || '');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          processes: [
            { processId: 'other-proc', packageVersion: '9.9.9' },
            {
              processId: 'proc-1',
              packageVersion: '0.0.1a9',
              packageVersionSource: 'dist-info',
              cpuPct: 0.25,
              rssMb: 64,
            },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    const transport = new AgentStdioTransport({
      baseUrl: `http://127.0.0.1:${port}`,
      token: 'secret-token',
      serverName: 'markitdown',
      spawnRequest: { processKey: 'srv:markitdown|shared', uidClass: 'shared', command: 'uvx', args: ['markitdown-mcp'], env: {} },
    });
    (transport as unknown as { processId: string }).processId = 'proc-1';
    try {
      const snapshot = await transport.getProcessSnapshot();
      expect(snapshot?.packageVersion).toBe('0.0.1a9');
      expect(snapshot?.packageVersionSource).toBe('dist-info');
      expect(snapshot?.cpuPct).toBe(0.25);
      expect(authHeader).toBe('Bearer secret-token');

      const pending = new AgentStdioTransport({
        baseUrl: `http://127.0.0.1:${port}`,
        token: 'secret-token',
        serverName: 'not-started',
        spawnRequest: { processKey: 'srv:not-started|shared', uidClass: 'shared', command: 'npx', args: ['pkg'], env: {} },
      });
      expect(await pending.getProcessSnapshot()).toBeUndefined();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
