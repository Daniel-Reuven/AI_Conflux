// functions/_auth/cookies.js
   //
   // Helpers for building/reading the session cookie.
   // HttpOnly = JavaScript in the browser CANNOT read this cookie (XSS protection).
   // Secure = only sent over HTTPS (Cloudflare Pages is always HTTPS, so safe to set).
   // SameSite=Lax = reasonable default CSRF protection for this use case.

   const COOKIE_NAME = "session";

   export function buildSetCookieHeader(token) {
     // Max-Age in seconds: 7 days
     return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800`;
   }

   export function buildClearCookieHeader() {
     return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
   }

   export function getSessionTokenFromRequest(request) {
     const cookieHeader = request.headers.get("Cookie") || "";
     const match = cookieHeader.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
     return match ? match[1] : null;
   }