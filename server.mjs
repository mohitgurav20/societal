import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runLifeLinePipeline } from './server/lifeline-graph.mjs';
import { createWhatsAppService, verifyWhatsAppSignature, whatsappStatus } from './server/whatsapp.mjs';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT || 3001);
const IS_PRODUCTION = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
const STATIC_ROOT = IS_PRODUCTION ? resolve(ROOT, 'dist') : ROOT;
const requests = new Map();
let whatsappService;

async function loadEnv() {
  try {
    const source = await readFile(resolve(ROOT, '.env'), 'utf8');
    for (const line of source.split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (match && process.env[match[1]] === undefined) {
        process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
      }
    }
  } catch {
    // The local simulation works without an environment file.
  }
}

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(data));
}

async function readJson(request) {
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 24_000) throw new Error('Request is too large.');
  }
  try {
    return JSON.parse(raw || '{}');
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

async function readRawBody(request, limit = 1024 * 1024) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new Error('Webhook body is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

function normalizedInput(body) {
  const resource = ['icu', 'blood', 'oxygen'].includes(body.resource) ? body.resource : '';
  const city = String(body.city || '').trim().replace(/[<>]/g, '').slice(0, 80);
  const bloodGroup = String(body.bloodGroup || '').trim().toUpperCase();
  const urgency = ['critical', 'urgent', 'soon'].includes(body.urgency) ? body.urgency : 'urgent';
  const units = Math.max(1, Math.min(6, Number.parseInt(body.units, 10) || 1));
  const note = String(body.note || '').trim().replace(/[<>]/g, '').slice(0, 180);
  if (!resource) throw new Error('Choose a resource type.');
  if (!city) throw new Error('Add a city or town to begin.');
  if (resource === 'blood' && !/^(A|B|AB|O)[+-]$/.test(bloodGroup)) {
    throw new Error('Choose a valid blood group.');
  }
  return { resource, city, bloodGroup: resource === 'blood' ? bloodGroup : '', urgency, units, note };
}

async function createRequestRecord(input, { channel = 'web' } = {}) {
  const id = randomUUID();
  const pipeline = await runLifeLinePipeline(input, id);
  const record = {
    id,
    channel,
    createdAt: new Date().toISOString(),
    input: pipeline.input,
    summary: pipeline.summary,
    aiMode: pipeline.aiMode,
    agentTrace: pipeline.events,
    pipelineState: pipeline.transferState,
    status: 'search_complete',
    selectedFacilityId: '',
    facilities: pipeline.facilities
  };
  requests.set(id, record);
  return record;
}

async function handleApi(request, response, url) {
  if (request.method === 'GET' && url.pathname === '/api/whatsapp/status') {
    return sendJson(response, 200, {
      ...whatsappStatus(process.env),
      localTestAvailable: !IS_PRODUCTION
    });
  }

  if (request.method === 'GET' && url.pathname === '/api/whatsapp/inbox') {
    const count = [...requests.values()].filter((record) => record.channel === 'whatsapp').length;
    return sendJson(response, 200, { count });
  }

  if (request.method === 'GET' && url.pathname === '/api/whatsapp/webhook') {
    const mode = url.searchParams.get('hub.mode');
    const verifyToken = String(process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
    const challenge = url.searchParams.get('hub.challenge');
    if (!verifyToken) return sendJson(response, 503, { error: 'WhatsApp verify token is not configured.' });
    if (mode !== 'subscribe' || url.searchParams.get('hub.verify_token') !== verifyToken || !challenge) {
      response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Webhook verification failed');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }).end(challenge);
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/whatsapp/webhook') {
    const appSecret = String(process.env.WHATSAPP_APP_SECRET || '').trim();
    if (!appSecret) return sendJson(response, 503, { error: 'WhatsApp webhook signature validation is not configured.' });
    const rawBody = await readRawBody(request);
    if (!verifyWhatsAppSignature(rawBody, request.headers['x-hub-signature-256'], appSecret)) {
      return sendJson(response, 401, { error: 'Invalid WhatsApp webhook signature.' });
    }
    let payload;
    try { payload = JSON.parse(rawBody.toString('utf8')); }
    catch { return sendJson(response, 400, { error: 'Webhook payload must be valid JSON.' }); }
    sendJson(response, 200, { received: true });
    setImmediate(() => whatsappService.processWebhook(payload).catch((error) => {
      console.error('WhatsApp webhook processing failed:', error instanceof Error ? error.message : 'unknown error');
    }));
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/whatsapp/local-message') {
    if (IS_PRODUCTION) return sendJson(response, 404, { error: 'Route not found.' });
    const body = await readJson(request);
    const result = await whatsappService.handleIncomingMessage({
      from: '15555550123',
      id: randomUUID(),
      type: 'text',
      text: { body: String(body.text || '').slice(0, 1000) }
    });
    return sendJson(response, 200, result);
  }

  if (request.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(response, 200, {
      status: 'ready',
      mode: 'simulation',
      orchestrator: 'LangGraph',
      agents: ['Voice', 'Calling', 'Ranking', 'Coordination'],
      geminiConfigured: Boolean((process.env.GEMINI_API_KEY || '').trim()),
      whatsappConfigured: whatsappStatus(process.env).configured,
      liveFacilityCalls: false,
      liveMaps: false
    });
  }

  if (request.method === 'POST' && url.pathname === '/api/requests') {
    const input = normalizedInput(await readJson(request));
    const record = await createRequestRecord(input);
    return sendJson(response, 201, { request: record });
  }

  const match = url.pathname.match(/^\/api\/requests\/([a-f0-9-]+)(?:\/(step))?$/i);
  if (!match) return sendJson(response, 404, { error: 'API route not found.' });
  const record = requests.get(match[1]);
  if (!record) return sendJson(response, 404, { error: 'This demo request has expired. Start a new search.' });
  if (request.method === 'GET' && !match[2]) return sendJson(response, 200, { request: record });

  if (request.method === 'POST' && match[2] === 'step') {
    const body = await readJson(request);
    const action = String(body.action || '');
    if (action === 'select') {
      const facility = record.facilities.find((item) => item.id === body.facilityId && item.status === 'confirmed');
      if (!facility) return sendJson(response, 400, { error: 'Choose a confirmed demo receiver.' });
      record.selectedFacilityId = facility.id;
      record.status = 'selected';
      record.agentTrace.push({ agent: 'Coordination Agent', status: 'complete', detail: 'Family selected a demo receiver.', completedAt: new Date().toISOString() });
    } else if (action === 'connect' && record.status === 'selected') {
      record.status = 'connected';
      record.agentTrace.push({ agent: 'Coordination Agent', status: 'complete', detail: 'Demo family connection recorded.', completedAt: new Date().toISOString() });
    } else if (action === 'dispatch' && record.status === 'connected') {
      record.status = 'in_transit';
      record.agentTrace.push({ agent: 'Coordination Agent', status: 'complete', detail: 'Demo transfer marked in progress.', completedAt: new Date().toISOString() });
    } else if (action === 'received' && record.status === 'in_transit') {
      record.status = 'received';
      record.agentTrace.push({ agent: 'Coordination Agent', status: 'complete', detail: 'Demo receipt recorded.', completedAt: new Date().toISOString() });
    } else if (action === 'close' && ['received', 'selected', 'connected', 'in_transit'].includes(record.status)) {
      record.status = 'closed';
      record.agentTrace.push({ agent: 'Coordination Agent', status: 'complete', detail: 'Demo request closed by family.', completedAt: new Date().toISOString() });
    } else {
      return sendJson(response, 409, { error: 'Complete the previous demo step first.' });
    }
    return sendJson(response, 200, { request: record });
  }

  return sendJson(response, 405, { error: 'Method not allowed.' });
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

async function handleStatic(url, response) {
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    response.writeHead(400).end('Bad request');
    return;
  }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = resolve(STATIC_ROOT, relative);
  if (filePath !== STATIC_ROOT && !filePath.startsWith(STATIC_ROOT + sep)) {
    response.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('Not a file');
    const content = await readFile(filePath);
    response.writeHead(200, {
      'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    });
    response.end(content);
  } catch {
    if (!extname(pathname)) {
      try {
        const index = await readFile(resolve(STATIC_ROOT, 'index.html'));
        response.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'strict-origin-when-cross-origin'
        });
        response.end(index);
        return;
      } catch {
        // Fall through to the standard not-found response.
      }
    }
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

await loadEnv();
whatsappService = createWhatsAppService({
  env: process.env,
  createRequest: (input, options) => createRequestRecord(normalizedInput(input), options)
});
createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) await handleApi(request, response, url);
    else await handleStatic(url, response);
  } catch (error) {
    const status = error.message.includes('too large') ? 413 : 400;
    sendJson(response, status, { error: error.message || 'Unable to process this request.' });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log('LifeLine AI demo running at http://127.0.0.1:' + PORT);
  console.log('Local simulation is available. Gemini configured: ' + Boolean((process.env.GEMINI_API_KEY || '').trim()));
});
