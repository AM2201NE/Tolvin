const { spawn } = require('child_process');

const p = spawn('python', ['RLM/rlm_sandbox.py'], { 
  env: { ...process.env, PYTHONUNBUFFERED: '1', GEMINI_API_KEY: process.env.GEMINI_API_KEY || '' }, 
  stdio: ['pipe', 'pipe', 'pipe'] 
});

p.stdout.on('data', d => console.log('stdout:', d.toString()));
p.stderr.on('data', d => console.error('stderr:', d.toString()));
p.on('exit', c => console.log('exit:', c));

setTimeout(() => { 
  console.log('Sending request...'); 
  p.stdin.write(JSON.stringify({
    id: 'test-1', 
    type: 'execute_python', 
    payload: {code: 'print("Hello")', timeout: 10}, 
    timestamp: Date.now()
  }) + '\n'); 
}, 1000);

setTimeout(() => p.kill(), 15000);