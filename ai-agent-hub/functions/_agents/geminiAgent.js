// functions/_agents/geminiAgent.js
   //
   // Real adapter for Google's Gemini API (via Google AI Studio / Generative
   // Language API). Same contract as every other adapter: sendMessage({...})
   // returns { success, text, error }.
   //
   // Gemini's chat format differs from OpenAI's: instead of a flat messages
   // array with "role", it uses "contents" with role "user"/"model" and
   // parts arrays. We translate our conversationHistory shape into that here
   // so the rest of the app never needs to know Gemini's specific format.

   const MODEL = "gemini-3.6-flash";

   export async function sendMessage({ message, conversationHistory = [], apiKey }) {
     if (!apiKey) {
       return { success: false, text: null, error: "No Gemini API key provided" };
     }

     const contents = [
       ...conversationHistory.map((m) => ({
         role: m.role === "assistant" ? "model" : "user",
         parts: [{ text: m.content }],
       })),
       { role: "user", parts: [{ text: message }] },
     ];

     const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

     let response;
     try {
       response = await fetch(url, {
         method: "POST",
         headers: {
           "Content-Type": "application/json",
           "x-goog-api-key": apiKey,
         },
         body: JSON.stringify({ contents }),
       });
     } catch (err) {
       return { success: false, text: null, error: `Network error: ${err.message}` };
     }

     const data = await response.json();

     if (!response.ok) {
       return { success: false, text: null, error: data.error?.message || "Gemini API error" };
     }

     const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
     if (!text) {
       return { success: false, text: null, error: "Gemini returned no usable text (possibly blocked by safety filters)" };
     }

     return { success: true, text, error: null };
   }