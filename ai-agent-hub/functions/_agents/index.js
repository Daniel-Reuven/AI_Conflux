// functions/_agents/index.js
   //
   // Central registry mapping a short agent ID (used by the frontend) to its
   // adapter module. To add a new real agent later:
   //   1. Create functions/_agents/openaiAgent.js implementing sendMessage()
   //      with the same signature as dummyAgent.js
   //   2. Import it below and add one line to the `agents` object.
   // No other file in the project needs to change - that's the whole point
   // of this pattern (agile / no monolith).

import * as dummyAgent from "./dummyAgent.js";
import * as openaiAgent from "./openaiAgent.js";
import * as geminiAgent from "./geminiAgent.js";
import * as claudeAgent  from "./claudeAgent.js";

export const agents = {
 dummy: dummyAgent,
 openai: openaiAgent,
 gemini: geminiAgent,
 claude: claudeAgent,
};
   export function getAgent(agentId) {
     const agent = agents[agentId];
     if (!agent) {
       throw new Error(`Unknown agent: ${agentId}`);
     }
     return agent;
   }