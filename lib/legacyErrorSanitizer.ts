/**
 * Standalone sanitizer for the legacy "conversation too large" error text.
 *
 * Older saved chat histories (from before automatic context compaction
 * existed) may contain the message:
 *   "Error: This conversation is too large for the model's context window
 *    even after compacting. Try starting a new chat, or ask about a smaller
 *    portion of your notes."
 * persisted as an assistant message. The model then sees it inside the
 * conversation history and imitates it as its own answer. This module scrubs
 * every variant of that text wherever it appears (history sent to the model,
 * rendered messages, persisted sessions, error payloads) so the message can
 * never be shown or repeated again.
 *
 * Lives in its own module (no imports) so both services/geminiService and
 * services/dataService can use it without creating an import cycle.
 */

const LEGACY_CONTEXT_ERROR_RE =
    /(?:Error:\s*)?This conversation is too large for the model.?s context window(?: even after compacting)?[.!?]?(?:\s*(?:Try starting a new chat,? or ask about a smaller portion of your notes|or ask about a smaller portion of your notes)[.!?]?)?/gi;

const REPLACEMENT =
    "Earlier in this chat the assistant hit the old context-size limit before automatic compaction existed. That limitation is gone now — I can handle conversations and attachments of any size. Just ask me again and I'll answer fully.";

export function sanitizeLegacyContextErrorText(text: string): string {
    if (!text || typeof text !== "string") return text;
    LEGACY_CONTEXT_ERROR_RE.lastIndex = 0;
    if (!LEGACY_CONTEXT_ERROR_RE.test(text)) return text;
    LEGACY_CONTEXT_ERROR_RE.lastIndex = 0;
    return text.replace(LEGACY_CONTEXT_ERROR_RE, REPLACEMENT);
}
