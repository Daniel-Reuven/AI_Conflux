// functions/_agents/claudeAgent.js
//
// Real adapter for Anthropic's Claude API. Same contract as every other
// adapter: sendMessage({...}) returns { success, text, error }.
//
// Some Anthropic API keys are scoped to multiple workspaces rather than
// one - those REQUIRE an anthropic-workspace-id header on every request
// (single-workspace keys don't need it). workspaceId is optional here;
// if the user's key needs it and it's missing, Anthropic's own error
// message explains exactly what's needed, which we surface as-is.

const MODEL = "claude-sonnet-5";
const API_VERSION = "2023-06-01";

export async function sendMessage({ message, conversationHistory = [], apiKey, workspaceId }) {
 if (!apiKey) {
   return { success: false, text: null, error: "No Claude API key provided" };
 }

 const messages = [
   ...conversationHistory.map((m) => ({ role: m.role, content: m.content })),
   { role: "user", content: message },
 ];

 const headers = {
   "Content-Type": "application/json",
   "x-api-key": apiKey,
   "anthropic-version": API_VERSION,
 };
 if (workspaceId) {
   headers["anthropic-workspace-id"] = workspaceId;
 }

 let response;
 try {
   response = await fetch("https://api.anthropic.com/v1/messages", {
     method: "POST",
     headers,
     body: JSON.stringify({
       model: MODEL,
       max_tokens: 1024,
       messages,
     }),
   });
 } catch (err) {
   return { success: false, text: null, error: `Network error: ${err.message}` };
 }

 const data = await response.json();

 if (!response.ok) {
   return { success: false, text: null, error: data.error?.message || "Claude API error" };
 }

 const textBlock = data.content?.find((block) => block.type === "text");
 if (!textBlock) {
   return { success: false, text: null, error: "Claude returned no text content" };
 }

 return { success: true, text: textBlock.text, error: null };
}