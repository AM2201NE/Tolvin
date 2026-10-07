/**
 * Test file for oversized task orchestration
 * This tests the chunked map-reduce workflow for handling large content
 */

import { rlmService, initializeRLM, OversizedTaskPayload } from './services/rlmService';

async function testOversizedTask() {
  console.log('=== Testing Oversized Task Orchestration ===\n');
  
  // Initialize RLM
  await initializeRLM();
  
  if (!rlmService.isAvailable()) {
    console.log('RLM sandbox not available - skipping test');
    return;
  }
  
  // Create a large test content (simulating a large document)
  const largeContent = `
# Large Document Test

This is a test document that simulates a very large piece of content that would exceed the model's context window.

## Section 1: Introduction
${'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(1000)}

## Section 2: Technical Details
${'Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. '.repeat(1000)}

## Section 3: Code Examples
${'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris. '.repeat(1000)}

## Section 4: Conclusion
${'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore. '.repeat(1000)}
  `.trim();
  
  console.log(`Test content length: ${largeContent.length} characters`);
  console.log(`Estimated tokens: ~${Math.ceil(largeContent.length / 4)}\n`);
  
  const payload: OversizedTaskPayload = {
    content: largeContent,
    question: 'Summarize the key points from this document, focusing on the technical details and code examples.',
    config: {
      chunkSize: 50000, // Smaller chunks for testing
      maxChunks: 10,
      onProgress: (progress) => {
        console.log(`Progress: ${progress.phase} - Chunk ${progress.currentChunk}/${progress.totalChunks}`);
        if (progress.chunkPreview) {
          console.log(`  Preview: ${progress.chunkPreview.substring(0, 100)}...`);
        }
        if (progress.error) {
          console.log(`  Error: ${progress.error}`);
        }
      }
    }
  };
  
  console.log('Starting oversized task...\n');
  
  try {
    const result = await rlmService.executeOversizedTask(payload);
    
    console.log('\n=== Result ===');
    console.log(`Success: ${result.success}`);
    console.log(`Chunks processed: ${result.chunksProcessed}`);
    console.log(`Duration: ${result.durationMs}ms`);
    
    if (result.success) {
      console.log(`\nAnswer:\n${result.answer}`);
      console.log(`\nNotes length: ${result.notes?.length || 0} characters`);
    } else {
      console.log(`Error: ${result.error}`);
    }
  } catch (error) {
    console.error('Test failed:', error);
  }
}

async function testOversizedTaskStreaming() {
  console.log('\n=== Testing Oversized Task Streaming ===\n');
  
  if (!rlmService.isAvailable()) {
    console.log('RLM sandbox not available - skipping test');
    return;
  }
  
  const largeContent = 'Test content '.repeat(5000); // ~50KB
  
  const payload: OversizedTaskPayload = {
    content: largeContent,
    question: 'What is this content about?',
    config: {
      chunkSize: 10000,
      maxChunks: 5
    }
  };
  
  console.log('Starting streaming oversized task...\n');
  
  try {
    for await (const update of rlmService.executeOversizedTaskStreaming(payload)) {
      if (update.type === 'oversized_task_progress') {
        const p = update.payload;
        console.log(`Stream: ${p.phase} - ${p.currentChunk}/${p.totalChunks}`);
      }
    }
    console.log('\nStreaming complete!');
  } catch (error) {
    console.error('Streaming test failed:', error);
  }
}

// Run tests
async function runTests() {
  await testOversizedTask();
  await testOversizedTaskStreaming();
  console.log('\n=== All tests completed ===');
}

runTests().catch(console.error);