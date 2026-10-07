/**
 * Test the RLM sandbox OSINT integration end-to-end.
 * Spawns the sandbox process and runs osint_lookup + maigret_search
 * for a sample email address and username, then reports results.
 */
import { getRLMBridge } from './RLM/rlmBridgeV2';

async function main() {
  console.log('=== OSINT Integration Test ===\n');

  const bridge = await getRLMBridge({
    model: 'gemini-3.5-flash-lite',
    environment: 'local',
  });
  await bridge.start();

  await new Promise<void>((resolve) => {
    if (bridge.isSandboxReady()) resolve();
    else bridge.once('ready', () => resolve());
  });
  console.log('Sandbox booted:', bridge.isSandboxReady());

  // 1. ensure_osint_tools
  try {
    const res = await bridge.ensureOsintTools(['osint-ai', 'maigret']);
    console.log('\n[1] ensure_osint_tools:', JSON.stringify(res, null, 2));
  } catch (e) {
    console.error('\n[1] ensure_osint_tools FAILED:', e);
  }

  // 2. osint_lookup on an email
  try {
    const res = await bridge.osintLookup('miloudininja@gmail.com', 'email', [], 180);
    const text = typeof res === 'string' ? res : JSON.stringify(res, null, 2);
    console.log('\n[2] osint_lookup(email) result (first 6000 chars):\n', text.substring(0, 6000));
    if (typeof res !== 'string') {
      console.log('\n    target:', res.target, '| type:', res.target_type, '| tool:', res.tool);
      console.log('    has maigret:', !!res.maigret, '| match_count:', res.maigret?.match_count);
      console.log('    maigret_error:', res.maigret_error || '(none)');
    }
  } catch (e) {
    console.error('\n[2] osint_lookup(email) FAILED:', e);
  }

  // 3. maigret_search on the derived username
  try {
    const res = await bridge.maigretSearch('miloudininja', [], 180, 50);
    console.log('\n[3] maigret_search result:');
    if (typeof res === 'string') {
      console.log('   raw string:', res.substring(0, 2000));
    } else {
      console.log('   match_count:', res.match_count, '| matches:', res.matches?.length);
      console.log('   matches:', res.matches?.map((m: any) => `${m.site} -> ${m.url}`).join('\n            ') || '(none)');
      if (!res.matches?.length) {
        console.log('   raw:', JSON.stringify(res, null, 2).substring(0, 2000));
      }
    }
  } catch (e) {
    console.error('\n[3] maigret_search FAILED:', e);
  }

  await bridge.stop().catch(() => {});
  console.log('\n=== Test complete ===');
}

main().catch((e) => {
  console.error('Test runner error:', e);
  process.exit(1);
});