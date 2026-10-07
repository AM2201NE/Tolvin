import { rlmService } from './services/rlmService';

async function test() {
  await rlmService.initialize();
  console.log('Available:', rlmService.isAvailable());
  
  // Write a file
  const writeResult = await rlmService.writeFile('test_read.txt', 'Hello from test!');
  console.log('Write result:', writeResult);
  
  // Read the file
  const readResult = await rlmService.readFile('test_read.txt');
  console.log('Read result:', readResult);
  
  // List files
  const listResult = await rlmService.listFiles();
  console.log('List result:', listResult);
}

test().catch(console.error);