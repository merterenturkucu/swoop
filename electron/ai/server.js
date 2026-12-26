import { createServer } from 'http';
import { randomBytes, timingSafeEqual } from 'crypto';

/**
 * Offers the editor's tools to AI programs on this computer over MCP (Streamable HTTP, plain JSON answers).
 * Only 127.0.0.1, only with the key that is made anew at every start.
 */
export async function startToolServer(callEditor) {
  const token = randomBytes(24).toString('hex');
  const expected = Buffer.from(`Bearer ${token}`);

  async function answer(message, video) {
    const { method, params } = message;
    if (method === 'initialize') return { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'swoop', title: 'Swoop', version: '1.0.0' } };
    if (method === 'ping') return {};
    if (method === 'tools/list') return { tools: await callEditor('list', { video }) };
    if (method === 'tools/call') {
      const { text, images = [], error } = await callEditor('call', { name: params?.name, args: params?.arguments ?? {} });
      return { content: [{ type: 'text', text }, ...images.map((data) => ({ type: 'image', data, mimeType: 'image/jpeg' }))], isError: error === true };
    }
    return null;
  }

  const server = createServer((req, res) => {
    const key = Buffer.from(req.headers.authorization ?? '');
    const allowed = key.length === expected.length && timingSafeEqual(key, expected);
    // A web page always sends an Origin; the programs this is for never do.
    if (!allowed || req.headers.origin) return res.writeHead(401).end();
    if (req.method !== 'POST') return res.writeHead(405).end();
    const parts = [];
    let size = 0;
    req.on('data', (part) => {
      size += part.length;
      if (size > 4e6) req.destroy();
      else parts.push(part);
    });
    req.on('end', async () => {
      const send = (body) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', ...body }));
      let message;
      try {
        message = JSON.parse(Buffer.concat(parts).toString('utf8'));
      } catch {
        return send({ id: null, error: { code: -32700, message: 'Not JSON' } });
      }
      if (message?.id === undefined) return res.writeHead(202).end();
      try {
        const result = await answer(message, new URL(req.url, 'http://x').searchParams.has('video'));
        send(result ? { id: message.id, result } : { id: message.id, error: { code: -32601, message: `Unknown method ${message.method}` } });
      } catch (e) {
        send({ id: message.id, error: { code: -32000, message: e.message } });
      }
    });
  });
  // Watching a long recording takes longer than the usual limit.
  server.requestTimeout = 0;
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, token, close: () => server.close() };
}
