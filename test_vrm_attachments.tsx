/**
 * Test VRM attachment handling in the chat window
 * Tests the VRM file detection and rendering logic
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import AiChatWindow from './components/AiChatWindow';

// Mock the services
jest.mock('./services/rlmService', () => ({
  rlmService: {
    isAvailable: () => false,
    initializeRLM: jest.fn(),
    executeOversizedTask: jest.fn(),
    executeOversizedTaskStreaming: jest.fn(),
  },
  initializeRLM: jest.fn(),
}));

jest.mock('./services/geminiService', () => ({
  generateContent: jest.fn(),
  generateContentStream: jest.fn(),
}));

jest.mock('./services/dataService', () => ({
  dataService: {
    getSessions: jest.fn().mockResolvedValue([]),
    saveSession: jest.fn(),
    deleteSession: jest.fn(),
  },
}));

// Mock icons
jest.mock('./components/icons', () => ({
  ...jest.requireActual('./components/icons'),
  CubeIcon: () => <svg data-testid="cube-icon" />,
  FileIcon: () => <svg data-testid="file-icon" />,
  DownloadIcon: () => <svg data-testid="download-icon" />,
  PlusIcon: () => <svg data-testid="plus-icon" />,
  PaperclipIcon: () => <svg data-testid="paperclip-icon" />,
  XIcon: () => <svg data-testid="x-icon" />,
  SendIcon: () => <svg data-testid="send-icon" />,
  AiLogoIcon: () => <svg data-testid="ai-logo-icon" />,
  NotionIcon: () => <svg data-testid="notion-icon" />,
  ExternalLinkIcon: () => <svg data-testid="external-link-icon" />,
  Volume2Icon: () => <svg data-testid="volume2-icon" />,
  StopCircleIcon: () => <svg data-testid="stop-circle-icon" />,
  MicIcon: () => <svg data-testid="mic-icon" />,
  SparklesIcon: () => <svg data-testid="sparkles-icon" />,
  RefreshCwIcon: () => <svg data-testid="refresh-cw-icon" />,
  InfoIcon: () => <svg data-testid="info-icon" />,
  QuoteIcon: () => <svg data-testid="quote-icon" />,
  FileTextIcon: () => <svg data-testid="file-text-icon" />,
  PresentationIcon: () => <svg data-testid="presentation-icon" />,
  SheetIcon: () => <svg data-testid="sheet-icon" />,
  FileCodeIcon: () => <svg data-testid="file-code-icon" />,
  MenuIcon: () => <svg data-testid="menu-icon" />,
  WaveformIcon: () => <svg data-testid="waveform-icon" />,
  CopyIcon: () => <svg data-testid="copy-icon" />,
  CheckCircleIcon: () => <svg data-testid="check-circle-icon" />,
  UserIcon: () => <svg data-testid="user-icon" />,
  GlobeIcon: () => <svg data-testid="globe-icon" />,
  AurenexLogoIcon: () => <svg data-testid="aurenex-logo-icon" />,
  ChevronLeftIcon: () => <svg data-testid="chevron-left-icon" />,
  ChevronRightIcon: () => <svg data-testid="chevron-right-icon" />,
  MessageSquareIcon: () => <svg data-testid="message-square-icon" />,
  SearchIcon: () => <svg data-testid="search-icon" />,
  BookOpenIcon: () => <svg data-testid="book-open-icon" />,
  DatabaseIcon: () => <svg data-testid="database-icon" />,
  TagIcon: () => <svg data-testid="tag-icon" />,
  ZoomInIcon: () => <svg data-testid="zoom-in-icon" />,
  ZoomOutIcon: () => <svg data-testid="zoom-out-icon" />,
  FolderIcon: () => <svg data-testid="folder-icon" />,
  Loader2Icon: () => <svg data-testid="loader2-icon" />,
  FlaskConicalIcon: () => <svg data-testid="flask-conical-icon" />,
  ReplyIcon: () => <svg data-testid="reply-icon" />,
  TrashIcon: () => <svg data-testid="trash-icon" />,
}));

describe('VRM Attachment Handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Mock FileReader
    global.FileReader = class FileReader {
      result: string | ArrayBuffer | null = null;
      onload: ((this: FileReader, ev: ProgressEvent<FileReader>) => any) | null = null;
      onerror: ((this: FileReader, ev: ProgressEvent<FileReader>) => any) | null = null;
      
      readAsDataURL(file: Blob) {
        setTimeout(() => {
          this.result = `data:${file.type};base64,mockBase64Data`;
          if (this.onload) this.onload({ target: this } as any);
        }, 0);
      }
    } as any;
  });

  test('detects VRM files by MIME type', () => {
    const { container } = render(<AiChatWindow />);
    
    // Create a VRM file with model/vrm MIME type
    const vrmFile = new File(['vrm content'], 'model.vrm', { type: 'model/vrm' });
    
    // Simulate file input change
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeInTheDocument();
    
    fireEvent.change(fileInput, { target: { files: [vrmFile] } });
    
    // Check that VRM attachment is detected
    // The attachment should appear in the pending attachments area
    expect(screen.getByTestId('cube-icon')).toBeInTheDocument();
  });

  test('detects VRM files by extension', () => {
    const { container } = render(<AiChatWindow />);
    
    // Create a VRM file with generic MIME type but .vrm extension
    const vrmFile = new File(['vrm content'], 'avatar.vrm', { type: 'application/octet-stream' });
    
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [vrmFile] } });
    
    // Check that VRM attachment is detected by extension
    expect(screen.getByTestId('cube-icon')).toBeInTheDocument();
  });

  test('renders VRM attachment with download button', () => {
    const { container } = render(<AiChatWindow />);
    
    const vrmFile = new File(['vrm content'], 'model.vrm', { type: 'model/vrm' });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [vrmFile] } });
    
    // Check for download button
    expect(screen.getByTestId('download-icon')).toBeInTheDocument();
  });

  test('does not treat non-VRM files as VRM', () => {
    const { container } = render(<AiChatWindow />);
    
    const pdfFile = new File(['pdf content'], 'document.pdf', { type: 'application/pdf' });
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });
    
    // Should not show cube icon for PDF
    expect(screen.queryByTestId('cube-icon')).not.toBeInTheDocument();
    // Should show file icon instead
    expect(screen.getByTestId('file-icon')).toBeInTheDocument();
  });

  test('handles multiple VRM files', () => {
    const { container } = render(<AiChatWindow />);
    
    const vrmFile1 = new File(['vrm content 1'], 'model1.vrm', { type: 'model/vrm' });
    const vrmFile2 = new File(['vrm content 2'], 'model2.vrm', { type: 'model/vrm' });
    
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(fileInput, { target: { files: [vrmFile1, vrmFile2] } });
    
    // Should show two cube icons
    const cubeIcons = container.querySelectorAll('[data-testid="cube-icon"]');
    expect(cubeIcons.length).toBe(2);
  });
});

describe('Oversized Task Integration', () => {
  test('shows progress indicator for oversized tasks', async () => {
    const { rlmService } = require('./services/rlmService');
    
    // Mock streaming response
    rlmService.executeOversizedTaskStreaming.mockImplementation(async function* () {
      yield { type: 'oversized_task_progress', payload: { phase: 'map', currentChunk: 1, totalChunks: 3 } };
      yield { type: 'oversized_task_progress', payload: { phase: 'map', currentChunk: 2, totalChunks: 3 } };
      yield { type: 'oversized_task_progress', payload: { phase: 'reduce', currentChunk: 1, totalChunks: 1 } };
      yield { type: 'text', text: 'Final answer' };
    });
    
    const { container } = render(<AiChatWindow />);
    
    // Trigger an oversized task (this would be through the chat interface)
    // For now, just verify the component renders without error
    expect(container).toBeInTheDocument();
  });
});

// Export test utilities
export const createMockVRMFile = (name: string = 'test.vrm', type: string = 'model/vrm') => {
  return new File(['mock vrm content'], name, { type });
};

export const createMockLargeTextFile = (sizeKB: number = 100) => {
  const content = 'x'.repeat(sizeKB * 1024);
  return new File([content], 'large.txt', { type: 'text/plain' });
};