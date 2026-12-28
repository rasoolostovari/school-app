/**
 * Shared origin allow-list used by both Express CORS and Socket.IO.
 * Keeps HTTP API and real-time WebSocket connectivity consistent across:
 *   - configured FRONTEND_URL / TUNNEL_URL / CORS_ALLOWED_ORIGINS
 *   - Capacitor / Ionic mobile WebViews (https://localhost, capacitor://localhost, ionic://localhost)
 *   - private LAN IPv4 addresses (school Wi-Fi / intranet deployments)
 *   - official HTTPS tunnel domains (trycloudflare.com, pinggy, ngrok, run.app, loca.lt)
 */
function isAllowedOrigin(origin, config = {}) {
  if (!origin) return true; // Same-origin, server-to-server, or test runner

  const allowedList = [
    config?.frontendUrl,
    process.env.FRONTEND_URL,
    process.env.TUNNEL_URL,
    ...(process.env.CORS_ALLOWED_ORIGINS ? process.env.CORS_ALLOWED_ORIGINS.split(',') : []),
  ]
    .filter(Boolean)
    .map((u) => String(u).trim().replace(/\/+$/, ''));

  const normalizedOrigin = String(origin).trim().replace(/\/+$/, '');
  if (allowedList.includes(normalizedOrigin)) return true;

  // Local development & Capacitor/Ionic mobile WebView origins (Android/iOS APK)
  if (/^(capacitor|ionic|https?):\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin)) {
    return true;
  }

  // Private LAN IPv4 addresses (school intranet / Wi-Fi server deployments)
  if (
    /^https?:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(
      normalizedOrigin
    )
  ) {
    return true;
  }

  // Official cloud preview and tunnel endpoints used by EduConnect server deployments
  if (
    /^https:\/\/[a-z0-9.-]+\.(trycloudflare\.com|pinggy\.link|pinggy\.io|run\.app|ngrok-free\.app|ngrok\.io|loca\.lt)(:\d+)?$/i.test(
      normalizedOrigin
    )
  ) {
    return true;
  }

  return false;
}

module.exports = { isAllowedOrigin };
