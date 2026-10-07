import { rlmService } from './services/rlmService';

async function test() {
  await rlmService.initialize();
  console.log('Available:', rlmService.isAvailable());
  const result = await rlmService.readFile('server_test.txt');
  console.log('Read result:', result);
}

test().catch(console.error);