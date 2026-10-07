const { spawn } = require('child_process');

const p = spawn('node', ['-e', 'console.log("Child GEMINI_API_KEY:", process.env.GEMINI_API_KEY ? "SET" : "NOT SET")'], { 
  env: { ...process.env, GEMINI_API_KEY: process.env.GEMINI_API_KEY || '' } 
});

p.stdout.on('data', d => console.log('stdout:', d.toString()));
p.stderr.on('data', d => console.error('stderr:', d.toString()));
p.on('exit', c => console.log('exit:', c));