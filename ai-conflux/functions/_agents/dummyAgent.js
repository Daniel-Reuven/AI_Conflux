// functions/_agents/dummyAgent.js
   //
   // A fake "agent" adapter — no real AI call. Its only job is to prove that
   // the routing/interface plumbing works before we wire up real API keys.
   // Every real adapter (OpenAI, Gemini, Claude) will follow this exact same
   // function signature and return shape.

   export async function sendMessage({ message, conversationHistory = [], apiKey }) {
     // Contract: every adapter MUST return { success, text, error }
     return {
       success: true,
       text: `Echo: ${message}`,
       error: null,
     };
   }