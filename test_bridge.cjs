const { RLMBridge } = require('./dist/RLM/rlmBridge.js');

async function test() {
  const bridge = new RLMBridge();
  try {
    const info = await bridge.start();
    console.log('Bridge started:', info);
    const result = await bridge.executePython('print("Hello from bridge")');
    console.log('Execute result:', result);
    await bridge.stop();
  } catch (e) {
    console.error('Error:', e);
  }
}

test();