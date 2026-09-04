async function s(r,o,l,i){if(i({type:"tool_start",payload:{toolName:`Cog-RAG: Initializing cognitive framework for query: "${r.substring(0,30)}${r.length>30?"...":""}"`}}),o.length>0){i({type:"tool_start",payload:{toolName:`Cog-RAG: Assembling knowledge graph from ${o.length} source documents relating to the query...`}});const e=o.reduce((n,a)=>(n[a.sourceType]=(n[a.sourceType]||0)+1,n),{});let t=[];if(e.local&&t.push(`${e.local} local files`),e.notion&&t.push(`${e.notion} Notion pages`),e.drive&&t.push(`${e.drive} Drive documents`),t.length>0){const n=o.slice(0,2).map(a=>`"${a.title}"`).join(", ");i({type:"tool_start",payload:{toolName:`Cog-RAG: Injecting context from ${t.join(", ")} including ${n}...`}})}}else i({type:"tool_start",payload:{toolName:"Cog-RAG: Working with conceptual memory (No explicit documents found)..."}});return i({type:"tool_start",payload:{toolName:"Cog-RAG: Applying Dual-Hypergraph semantic clustering algorithms..."}}),`
--- COG-RAG (Cognitive-Inspired Dual-Hypergraph) ZERO-SHOT CONTEXT ---
You are operating within the Cog-RAG Dual-Hypergraph architecture. 
Instead of a pre-computed graph, you must dynamically apply the Cognitive-Inspired Two-Stage Retrieval (Eq. 9-16) for EVERY flashcard you generate.

**YOUR IN-CONTEXT COGNITIVE ALGORITHM:**
Stage 1 (Theme Alignment): For the current question you are processing, identify its overarching theme (X_theme). Match it to the narrative themes of the Source Chunks below.
Stage 2 (Fine-Grained Entity Retrieval): From the aligned chunks, extract specific entities (V_rel) and compute their high-order associations (E_dif).
Stage 3 (Generation): Synthesize the explanation using ONLY this aligned information to completely eliminate hallucination. 

**RAW SOURCE REPOSITORY (D = {D1, D2, ..., DN}):**
${o.map((e,t)=>`[src_${t}] TITLE: ${e.title} (${e.sourceType})
CONTENT: ${e.text}`).join(`

`)}
-----------------------------------------------------------
`}export{s as executeCogRAGArchitecture};
