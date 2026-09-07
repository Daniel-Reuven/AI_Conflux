// functions/_agents/openaiAgent.js
   //
   // Real adapter for OpenAI's Chat Completions API.
   // Follows the exact same contract as dummyAgent.js: sendMessage({...})
   // returns { success, text, error }.

   export async function sendMessage({ message, conversationHistory = [], apiKey }) {
     if (!apiKey) {
       return { success: false, text: null, error: "No OpenAI API key provided" };
     }

     const messages = [
       ...conversationHistory.map((m) => ({ role: m.role, content: m.content })),
       { role: "user", content: message },
     ];

     let response;
     try {
       response = await fetch("https://api.openai.com/v1/chat/completions", {
         method: "POST",
         headers: {
           "Content-Type": "application/json",
           Authorization: `Bearer ${apiKey}`,
         },
         body: JSON.stringify({
           model: "gpt-4o-mini",
           messages,
         }),
       });
     } catch (err) {
       return { success: false, text: null, error: `Network error: ${err.message}` };
     }

     const data = await response.json();

     if (!response.ok) {
       return { success: false, text: null, error: data.error?.message || "OpenAI API error" };
     }

     return { success: true, text: data.choices[0].message.content, error: null };
   }