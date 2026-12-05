import http from 'node:http';
import worker from '../src/index.js';
import { createLocalEnv } from './local-runtime.mjs';
import { seedDemoDataIfEmpty } from './seed.mjs';

const PORT = Number(process.env.PORT || 8787);
const env = createLocalEnv();

await seedDemoDataIfEmpty(env);

const server = http.createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host || `localhost:${PORT}`}${req.url}`;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length > 0 && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined;

    const webReq = new Request(url, {
      method: req.method,
      headers: req.headers,
      body,
    });

    const webRes = await worker.fetch(webReq, env, { waitUntil() {} });
    const headersObj = {};
    webRes.headers.forEach((v, k) => {
      headersObj[k] = v;
    });
    res.writeHead(webRes.status, headersObj);
    const buf = Buffer.from(await webRes.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🟢 Tasklog local server running at http://localhost:${PORT}`);
  console.log(`   Demo account: admin@tasklog.example / tasklog123\n`);
});
