// functions/api/ping.js
   //
   // What this does:
   // This is a Cloudflare Pages Function. Because it lives at functions/api/ping.js,
   // Cloudflare automatically makes it available at the route: /api/ping
   // It runs server-side (not in the browser) — this is where our future
   // OpenAI/Gemini/Claude calls will live, so API keys never touch the client.
   //
   // onRequest handles ALL HTTP methods (GET, POST, etc.) for this route.
   // The `context` object gives us access to the request, environment vars/secrets, etc.

   export async function onRequest(context) {
     const responseBody = {
       status: "ok",
       message: "Pings Cloudflare Pages Function is alive",
       timestamp: new Date().toISOString(),
     };

     return new Response(JSON.stringify(responseBody), {
       headers: { "Content-Type": "application/json" },
     });
   }