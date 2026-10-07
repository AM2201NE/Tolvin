// API-level test for the OSINT pipeline — hits the same endpoints the app uses
const http = require('http');

function callRLM(type, payload, timeoutMs = 240000) {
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
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('timeout')); });
    req.write(data);
    req.end();
  });
}

async function main() {
  const t0 = Date.now();
  const results = [];

  // 1. ensure_osint_tools
  try {
    const r = await callRLM('ensure_osint_tools', { tools: ['osint-ai', 'maigret'] }, 60000);
    const tools = r.body?.result?.tools || [];
    const maigret = tools.find((t) => t.id === 'maigret');
    const osintAi = tools.find((t) => t.id === 'osint-ai');
    const ok = r.status === 200 && r.body.success === true && maigret?.installed && osintAi?.installed;
    results.push(['ensure_osint_tools', r.status, ok,
      `maigret=${maigret?.installed} osint-ai=${osintAi?.installed} ready=${r.body.result?.ready}`]);
  } catch (e) { results.push(['ensure_osint_tools', 'ERR', false, e.message]); }

  // 2. maigret_search on the derived username
  try {
    const r = await callRLM('maigret_search', { username: 'miloudininja', timeout: 180, topSites: 50 }, 240000);
    const result = r.body?.result;
    const ok = r.status === 200 && r.body.success === true && result?.match_count >= 3;
    const matches = (result?.matches || []).map((m) => `${m.site}(${m.url})`).join(', ');
    results.push(['maigret_search', r.status, ok, `match_count=${result?.match_count} ${matches || JSON.stringify(result).substring(0, 200)}`]);
  } catch (e) { results.push(['maigret_search', 'ERR', false, e.message]); }

  // 3. osint_lookup on the full email address (auto-trigger path that was broken)
  try {
    const r = await callRLM('osint_lookup', { target: 'miloudininja@gmail.com', targetType: 'email', timeout: 180 }, 240000);
    const result = r.body?.result;
    const ok = r.status === 200 && r.body.success === true && result?.maigret?.match_count >= 3;
    results.push(['osint_lookup(email)', r.status, ok,
      `type=${result?.target_type} maigret_match_count=${result?.maigret?.match_count} has_data=${!!result?.data?.skills} maigret_error=${result?.maigret_error || 'none'}`]);
  } catch (e) { results.push(['osint_lookup(email)', 'ERR', false, e.message]); }

  // 4. osint_lookup with auto target-type detection (the exact bug: whole message passed as target)
  try {
    const r = await callRLM('osint_lookup', { target: 'can you do an osint lookup on miloudininja@gmail.com please', targetType: 'auto', timeout: 180 }, 240000);
    const result = r.body?.result;
    // Auto-detect should still extract email type from the string
    const ok = r.status === 200 && r.body.success === true && result?.target_type === 'email' && result?.maigret?.match_count >= 3;
    results.push(['osint_lookup(auto-detect)', r.status, ok,
      `type=${result?.target_type} match_count=${result?.maigret?.match_count} error=${result?.error || 'none'}`]);
  } catch (e) { results.push(['osint_lookup(auto-detect)', 'ERR', false, e.message]); }

  console.log('\n========== OSINT API TEST RESULTS ==========');
  let pass = 0, fail = 0;
  for (const [name, status, ok, detail] of results) {
    const icon = ok ? '✅' : '❌';
    if (ok) pass++; else fail++;
    console.log(`${icon} ${name.padEnd(24)} [${status}] ${detail}`);
  }
  console.log(`\nTotal: ${results.length} | Pass: ${pass} | Fail: ${fail} | Time: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error('Test runner error:', e); process.exit(1); });