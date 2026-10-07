// Test: 503 handler logic — partial answer preservation + friendly message
// Simulates the exact logic from geminiService.ts outer catch (lines ~3276-3310)
// Run: node test_503_handler.cjs

function get503FriendlyMessage() {
    return "The AI model is experiencing high demand right now. Your partial answer (if any) is preserved — please try again in a few seconds. This is temporary and usually resolves quickly.";
}

// Replicate the generator's outer catch behavior
async function* simulateAgent(error, fullText, evidence, groundingChunks, personalityKey) {
    try {
        throw error; // simulate the failure point
    } catch (err) {
        try {
            const maybe503 = err?.status === 503 || err?.code === 503;
            const raw = err?.message || JSON.stringify(err);
            const lower = String(raw).toLowerCase();
            const looks503 = maybe503 || lower.includes('503') || lower.includes('high demand') || lower.includes('unavailable') || lower.includes('spikes in demand');
            if (looks503) {
                let friendly = "The AI model is experiencing high demand right now. Please try again in a few seconds. This is temporary and usually resolves quickly.";
                try { friendly = get503FriendlyMessage(); } catch {}
                const hasPartial = typeof fullText === 'string' && fullText.trim().length > 0;
                if (hasPartial) {
                    const ev = typeof evidence !== 'undefined' ? evidence : [];
                    const gc = typeof groundingChunks !== 'undefined' ? groundingChunks : [];
                    const pk = typeof personalityKey !== 'undefined' ? personalityKey : 'aurepal';
                    yield {
                        type: 'response_complete',
                        payload: {
                            answer: fullText + `\n\n> ⚠️ _${friendly}_`,
                            mediaToRender: [],
                            evidence: ev,
                            groundingChunks: gc,
                            personality: pk
                        }
                    };
                    return;
                }
                yield { type: 'error', payload: { message: friendly } };
                return;
            }
        } catch {}
        yield { type: 'error', payload: { message: err.message || "An error occurred during AI processing." } };
    }
}

async function collect(gen) {
    const out = [];
    for await (const item of gen) out.push(item);
    return out;
}

async function main() {
    let pass = 0, fail = 0;
    const check = (name, cond, detail) => {
        if (cond) { pass++; console.log(`✅ ${name}${detail ? ' — ' + detail : ''}`); }
        else { fail++; console.log(`❌ ${name}${detail ? ' — ' + detail : ''}`); }
    };

    // Case 1: 503 status with partial answer → soft response_complete preserving partial
    {
        const events = await collect(simulateAgent(
            { status: 503, message: 'The model is overloaded. Please try again later.' },
            'Here is the beginning of a great answer about zinc.',
            [{ title: 'Zinc source', uri: 'https://example.com/zinc' }],
            [{ web: { uri: 'https://example.com/zinc', title: 'Zinc source' } }],
            'aurepal'
        ));
        const last = events[events.length - 1];
        check('503 + partial → response_complete', last.type === 'response_complete', `got ${last.type}`);
        check('503 + partial → answer preserves fullText', last.payload.answer.includes('Here is the beginning of a great answer about zinc.'), last.payload.answer.substring(0, 80));
        check('503 + partial → friendly warning appended', last.payload.answer.includes('⚠️') && last.payload.answer.includes('high demand'), '...');
        check('503 + partial → evidence preserved', Array.isArray(last.payload.evidence) && last.payload.evidence.length === 1, JSON.stringify(last.payload.evidence));
        check('503 + partial → groundingChunks preserved', Array.isArray(last.payload.groundingChunks) && last.payload.groundingChunks.length === 1);
        check('503 + partial → personality preserved', last.payload.personality === 'aurepal');
        check('503 + partial → single event (no error event)', events.length === 1, `${events.length} events`);
    }

    // Case 2: 503 status with NO partial answer → friendly error, no raw JSON
    {
        const events = await collect(simulateAgent(
            { status: 503, message: 'The model is overloaded. Please try again later.' },
            '',
            [],
            [],
            'aurepal'
        ));
        const last = events[events.length - 1];
        check('503 no partial → error event', last.type === 'error', `got ${last.type}`);
        check('503 no partial → friendly message', last.payload.message.includes('high demand') && last.payload.message.includes('preserved'), last.payload.message.substring(0, 80));
        check('503 no partial → no raw JSON dump', !last.payload.message.includes('{"error"'), '...');
    }

    // Case 3: 503 detected via message text (not status field) — "spikes in demand"
    {
        const events = await collect(simulateAgent(
            { message: '503 Service Unavailable: The model is handling spikes in demand.' },
            'Partial answer before the spike.',
            [], [], 'scholar'
        ));
        const last = events[events.length - 1];
        check('503 via message text → response_complete', last.type === 'response_complete', `got ${last.type}`);
        check('503 via message text → partial preserved', last.payload.answer.includes('Partial answer before the spike.'));
    }

    // Case 4: Non-503 error → normal error path (raw message)
    {
        const events = await collect(simulateAgent(
            { message: 'Permission denied: API key revoked' },
            'some partial text',
            [], [], 'aurepal'
        ));
        const last = events[events.length - 1];
        check('non-503 → error event', last.type === 'error', `got ${last.type}`);
        check('non-503 → original message passed through', last.payload.message.includes('Permission denied'), last.payload.message);
    }

    // Case 5: undefined fullText (error before streaming started) → no crash, friendly error
    {
        const events = await collect(simulateAgent(
            { status: 503, message: 'overloaded' },
            undefined, undefined, undefined, undefined
        ));
        const last = events[events.length - 1];
        check('503 undefined vars → no crash, error event', last.type === 'error', `got ${last.type}`);
        check('503 undefined vars → friendly message', last.payload.message.includes('high demand'));
    }

    console.log(`\nTotal: ${pass + fail} | Pass: ${pass} | Fail: ${fail}`);
    process.exit(fail > 0 ? 1 : 0);
}

main().catch(e => { console.error('TEST CRASH:', e); process.exit(1); });
