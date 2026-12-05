// Ultra-fast non-blocking AGY Lifecycle Hook bridge -> local Catgirl Pet Hub (http://127.0.0.1:17342/api/event)
// Strictly outputs {}\n on stdout so it never blocks, mutates, or overrides AGY tool permissions.
import http from 'node:http';

const EVENT_ARG = process.argv[2] || '';
const HUB_PORT = Number(process.env.PET_PORT || 17342);

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  if (raw.length < 128 * 1024) raw += chunk;
});

process.stdin.on('end', () => {
  let payload = {};
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {}

  const body = JSON.stringify({
    type: EVENT_ARG || payload.hookEventName || 'PreInvocation',
    toolName: payload.toolCall?.name || '',
    error: payload.error || '',
    terminationReason: payload.terminationReason || '',
    conversationId: payload.conversationId || '',
  });

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    process.stdout.write('{}\n');
  };

  const req = http.request(
    {
      hostname: '127.0.0.1',
      port: HUB_PORT,
      path: '/api/event',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 350,
    },
    (res) => {
      res.resume();
      finish();
    },
  );

  req.on('error', finish);
  req.on('timeout', () => {
    req.destroy();
    finish();
  });

  req.write(body);
  req.end();
});
