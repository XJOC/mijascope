// A model server that speaks the OpenAI chat format on the job's own machine.
// The test says in the prompt what each call should cost: "in=1200 out=300",
// "slow=4" (seconds), "fail" (always 500, which the model SDK retries by
// itself), "flaky=1 id=abc" (400 once, which only Dify retries, then answers). Every call is written down: this ledger is what a provider would bill.
import { createServer } from 'node:http';

const ledger = [];
const seen = new Map();
const num = (text, name, fallback) => Number(text.match(new RegExp(`${name}=(\\d+(\\.\\d+)?)`))?.[1] ?? fallback);

createServer((req, res) => {
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', async () => {
    const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.url === '/ledger') return send(200, ledger);
    if (req.url.endsWith('/models')) return send(200, { object: 'list', data: [] });
    if (!req.url.endsWith('/chat/completions')) { ledger.push({ path: req.url, status: 404 }); return send(404, { error: { message: 'not here' } }); }
    const ask = JSON.parse(body);
    const text = JSON.stringify(ask.messages);
    const id = text.match(/id=([\w-]+)/)?.[1];
    const attempt = (seen.get(`${id}:${ask.model}`) ?? 0) + 1;
    if (id) seen.set(`${id}:${ask.model}`, attempt);
    const entry = { model: ask.model, id: id ?? null, asked: /in=\d+/.test(text), stream: !!ask.stream, at: Date.now() };
    await new Promise(done => setTimeout(done, 1000 * num(text, 'slow', 0.05)));
    const flaky = num(text, 'flaky', 0);
    const status = /\bfail\b/.test(text) ? 500 : flaky && attempt <= flaky ? 400 : 200;
    if (status !== 200) {
      ledger.push({ ...entry, status });
      return send(status, { error: { message: 'Generated failure.', type: 'server_error' } });
    }
    const usage = { prompt_tokens: num(text, 'in', 11), completion_tokens: num(text, 'out', 7) };
    usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
    ledger.push({ ...entry, status: 200, ...usage });
    const head = { id: `chatcmpl-${ledger.length}`, created: Math.floor(Date.now() / 1000), model: ask.model };
    if (!ask.stream) return send(200, { ...head, object: 'chat.completion', choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'Mock answer.' } }], usage });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = value => res.write(`data: ${JSON.stringify({ ...head, object: 'chat.completion.chunk', ...value })}\n\n`);
    chunk({ choices: [{ index: 0, delta: { role: 'assistant', content: 'Mock answer.' }, finish_reason: null }] });
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
    chunk({ choices: [], usage });
    res.end('data: [DONE]\n\n');
  });
}).listen(8000);
