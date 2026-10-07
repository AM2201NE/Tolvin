// Comprehensive RLM API endpoint test — all 8 tools + session info
const http = require('http');

function callRLM(type, payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify({ type, payload });
    const options = {
      hostname: 'localhost',
      port: 3000,
      path: '/api/rlm',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(data)
      }
    };
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(body) }); }
        catch (e) { resolve({ status: res.statusCode, body: { raw: body.substring(0, 500) } }); }
      });
    });
    req.on('error', reject);
    req.setTimeout(90000, () => { req.destroy(); reject(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

async function main() {
  const results = [];
  const t0 = Date.now();

  // 1. get_session_info
  try {
    const r = await callRLM('get_session_info', {});
    const ok = r.status === 200 && r.body.success === true && r.body.result.session_id;
    results.push(['get_session_info', r.status, ok, r.body.result.session_id || JSON.stringify(r.body).substring(0, 120)]);
  } catch (e) { results.push(['get_session_info', 'ERR', false, e.message]); }

  // 2. write_file
  try {
    const r = await callRLM('write_file', { path: 'test_output.txt', content: 'RLM test file content — zinc & citations' });
    const ok = r.status === 200 && r.body.success === true;
    results.push(['write_file', r.status, ok, JSON.stringify(r.body.result).substring(0, 120)]);
  } catch (e) { results.push(['write_file', 'ERR', false, e.message]); }

  // 3. read_file
  try {
    const r = await callRLM('read_file', { path: 'test_output.txt' });
    const ok = r.status === 200 && r.body.success === true && String(r.body.result?.content || '').includes('zinc');
    results.push(['read_file', r.status, ok, JSON.stringify(r.body.result).substring(0, 120)]);
  } catch (e) { results.push(['read_file', 'ERR', false, e.message]); }

  // 4. list_files
  try {
    const r = await callRLM('list_files', { path: '.' });
    const ok = r.status === 200 && r.body.success === true;
    results.push(['list_files', r.status, ok, JSON.stringify(r.body.result).substring(0, 120)]);
  } catch (e) { results.push(['list_files', 'ERR', false, e.message]); }

  // 5. search_files
  try {
    const r = await callRLM('search_files', { query: 'test', maxResults: 5 });
    const ok = r.status === 200 && r.body.success === true;
    results.push(['search_files', r.status, ok, JSON.stringify(r.body.result).substring(0, 120)]);
  } catch (e) { results.push(['search_files', 'ERR', false, e.message]); }

  // 6. run_command
  try {
    const r = await callRLM('run_command', { command: 'node', args: ['-e', 'console.log("hello from RLM run_command")'] });
    const ok = r.status === 200 && r.body.success === true;
    results.push(['run_command', r.status, ok, JSON.stringify(r.body.result).substring(0, 120)]);
  } catch (e) { results.push(['run_command', 'ERR', false, e.message]); }

  // 7. web_fetch
  try {
    const r = await callRLM('web_fetch', { url: 'https://example.com' });
    const ok = r.status === 200 && r.body.success === true;
    results.push(['web_fetch', r.status, ok, JSON.stringify(r.body.result).substring(0, 120)]);
  } catch (e) { results.push(['web_fetch', 'ERR', false, e.message]); }

  // 8. execute_javascript
  try {
    const r = await callRLM('execute_javascript', { code: 'console.log("JS sandbox works: " + (2+3))' });
    const ok = r.status === 200 && r.body.success === true;
    results.push(['execute_javascript', r.status, ok, JSON.stringify(r.body.result).substring(0, 120)]);
  } catch (e) { results.push(['execute_javascript', 'ERR', false, e.message]); }

  // 9. execute_python (needs Gemini API key for RLM completion loop)
  try {
    const r = await callRLM('execute_python', { code: 'print(2+3)' });
    const ok = r.status === 200 && r.body.success === true && r.body.result?.success !== false;
    results.push(['execute_python', r.status, ok, JSON.stringify(r.body.result).substring(0, 160)]);
  } catch (e) { results.push(['execute_python', 'ERR', false, e.message]); }

  console.log('\n========== RLM API TEST RESULTS ==========');
  let pass = 0, fail = 0;
  for (const [name, status, ok, detail] of results) {
    const icon = ok ? '✅' : '❌';
    if (ok) pass++; else fail++;
    console.log(`${icon} ${name.padEnd(20)} [${status}] ${detail}`);
  }
  console.log(`\nTotal: ${results.length} | Pass: ${pass} | Fail: ${fail} | Time: ${Date.now() - t0}ms`);
  console.log('Note: execute_python requires GEMINI_API_KEY for the RLM completion loop.');
}

main().catch(e => { console.error('Test runner error:', e); process.exit(1); });
