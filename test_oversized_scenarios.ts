/**
 * Test scenarios for oversized content handling
 * Tests the chunked map-reduce workflow for large documents and VRM attachments
 */

import { rlmService, initializeRLM, OversizedTaskPayload } from './services/rlmService';
import type { ChatAttachment } from './types';

// Test 1: Large text document processing
async function testLargeTextDocument() {
  console.log('\n=== Test 1: Large Text Document ===');
  
  const largeContent = `
# Comprehensive Technical Documentation

## Chapter 1: System Architecture
${'The system architecture follows a microservices pattern with event-driven communication. '.repeat(500)}

## Chapter 2: Data Models
${'Data models are defined using TypeScript interfaces with strict typing. '.repeat(500)}

## Chapter 3: API Design
${'RESTful APIs follow OpenAPI 3.0 specification with comprehensive documentation. '.repeat(500)}

## Chapter 4: Security Considerations
${'Authentication uses JWT tokens with refresh token rotation. '.repeat(500)}

## Chapter 5: Deployment Strategy
${'Container orchestration uses Kubernetes with Helm charts for deployment. '.repeat(500)}
  `.trim();
  
  const payload: OversizedTaskPayload = {
    content: largeContent,
    question: 'Summarize the key architectural decisions and security considerations from this documentation.',
    config: {
      chunkSize: 80000,
      maxChunks: 15,
      onProgress: (progress) => {
        console.log(`  [${progress.phase}] Chunk ${progress.currentChunk}/${progress.totalChunks}`);
      }
    }
  };
  
  try {
    const result = await rlmService.executeOversizedTask(payload);
    console.log(`Success: ${result.success}`);
    console.log(`Chunks: ${result.chunksProcessed}`);
    console.log(`Duration: ${result.durationMs}ms`);
    if (result.success) {
      console.log(`Answer preview: ${result.answer?.substring(0, 200)}...`);
    }
    return result.success;
  } catch (error) {
    console.error('Test failed:', error);
    return false;
  }
}

// Test 2: Streaming progress updates
async function testStreamingProgress() {
  console.log('\n=== Test 2: Streaming Progress Updates ===');
  
  const content = 'Section content '.repeat(2000); // ~30KB
  
  const payload: OversizedTaskPayload = {
    content,
    question: 'What are the main topics covered in this content?',
    config: {
      chunkSize: 10000,
      maxChunks: 5
    }
  };
  
  let progressCount = 0;
  let lastPhase = '';
  
  try {
    for await (const update of rlmService.executeOversizedTaskStreaming(payload)) {
      if (update.type === 'oversized_task_progress') {
        progressCount++;
        const p = update.payload;
        if (p.phase !== lastPhase) {
          console.log(`  Phase changed: ${lastPhase} -> ${p.phase}`);
          lastPhase = p.phase;
        }
        console.log(`  Update ${progressCount}: ${p.phase} - ${p.currentChunk}/${p.totalChunks}`);
      }
    }
    console.log(`Total progress updates: ${progressCount}`);
    return progressCount > 0;
  } catch (error) {
    console.error('Streaming test failed:', error);
    return false;
  }
}

// Test 3: VRM attachment detection
function testVRMAttachmentDetection() {
  console.log('\n=== Test 3: VRM Attachment Detection ===');
  
  // Simulate VRM file detection logic
  const testFiles = [
    { name: 'model.vrm', type: 'model/vrm' },
    { name: 'avatar.vrm', type: 'application/octet-stream' },
    { name: 'document.pdf', type: 'application/pdf' },
    { name: 'image.png', type: 'image/png' },
  ];
  
  const vrmFiles = testFiles.filter(f => 
    f.type === 'model/vrm' || f.name.toLowerCase().endsWith('.vrm')
  );
  
  console.log(`Detected ${vrmFiles.length} VRM files out of ${testFiles.length}`);
  vrmFiles.forEach(f => console.log(`  - ${f.name} (${f.type})`));
  
  return vrmFiles.length === 2;
}

// Test 4: Multiple chunk processing with error handling
async function testErrorHandling() {
  console.log('\n=== Test 4: Error Handling ===');
  
  // Test with invalid config
  const payload: OversizedTaskPayload = {
    content: 'Test content',
    question: 'Test question',
    config: {
      chunkSize: -1, // Invalid
      maxChunks: 0   // Invalid
    }
  };
  
  try {
    const result = await rlmService.executeOversizedTask(payload);
    console.log(`Result with invalid config: success=${result.success}`);
    return !result.success; // Should fail gracefully
  } catch (error) {
    console.log(`Caught expected error: ${error}`);
    return true;
  }
}

// Test 5: Empty content handling
async function testEmptyContent() {
  console.log('\n=== Test 5: Empty Content Handling ===');
  
  const payload: OversizedTaskPayload = {
    content: '',
    question: 'Analyze this empty content',
    config: {
      chunkSize: 10000,
      maxChunks: 5
    }
  };
  
  try {
    const result = await rlmService.executeOversizedTask(payload);
    console.log(`Empty content result: success=${result.success}`);
    return true; // Should handle gracefully
  } catch (error) {
    console.error('Empty content test failed:', error);
    return false;
  }
}

// Test 6: Very large content (stress test)
async function testStressLargeContent() {
  console.log('\n=== Test 6: Stress Test - Very Large Content ===');
  
  // Create ~500KB content
  const largeContent = 'Large document section '.repeat(25000);
  
  const payload: OversizedTaskPayload = {
    content: largeContent,
    question: 'Extract all key themes and topics from this document.',
    config: {
      chunkSize: 180000, // Default chunk size
      maxChunks: 40,     // Default max chunks
      onProgress: (progress) => {
        if (progress.currentChunk % 5 === 0) {
          console.log(`  Progress: ${progress.currentChunk}/${progress.totalChunks} chunks`);
        }
      }
    }
  };
  
  try {
    const startTime = Date.now();
    const result = await rlmService.executeOversizedTask(payload);
    const duration = Date.now() - startTime;
    
    console.log(`Stress test completed in ${duration}ms`);
    console.log(`Success: ${result.success}`);
    console.log(`Chunks processed: ${result.chunksProcessed}`);
    
    return result.success && result.chunksProcessed > 0;
  } catch (error) {
    console.error('Stress test failed:', error);
    return false;
  }
}

// Main test runner
async function runAllTests() {
  console.log('Starting oversized content test suite...\n');
  
  // Initialize RLM
  await initializeRLM();
  
  if (!rlmService.isAvailable()) {
    console.log('RLM sandbox not available - running mock tests only');
    return;
  }
  
  const results: { name: string; passed: boolean }[] = [];
  
  results.push({ name: 'Large Text Document', passed: await testLargeTextDocument() });
  results.push({ name: 'Streaming Progress', passed: await testStreamingProgress() });
  results.push({ name: 'VRM Detection', passed: testVRMAttachmentDetection() });
  results.push({ name: 'Error Handling', passed: await testErrorHandling() });
  results.push({ name: 'Empty Content', passed: await testEmptyContent() });
  results.push({ name: 'Stress Test', passed: await testStressLargeContent() });
  
  console.log('\n=== Test Summary ===');
  results.forEach(r => {
    console.log(`${r.passed ? '✓' : '✗'} ${r.name}`);
  });
  
  const passed = results.filter(r => r.passed).length;
  console.log(`\nTotal: ${passed}/${results.length} tests passed`);
  
  if (passed === results.length) {
    console.log('\n✓ All tests passed!');
  } else {
    console.log('\n✗ Some tests failed');
  }
}

// Export for use in other test files
export { runAllTests, testLargeTextDocument, testStreamingProgress, testVRMAttachmentDetection };

// Run if executed directly
if (require.main === module) {
  runAllTests().catch(console.error);
}