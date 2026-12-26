/** Standalone local Web UI renderer and 127.0.0.1 HTTP server. */
export {
  escapeHtml,
  renderSovereignCrownSvg,
  SOVEREIGN_DARK_TOKENS,
  SOVEREIGN_LIGHT_TOKENS,
  SOVEREIGN_PALETTE,
} from './brand.ts';
export { renderPayrollDashboardHtml } from './render.ts';
export { startPayrollUiServer, type PayrollUiServerHandle } from './server.ts';
export { isLoopbackHost, normalizeLoopbackHost } from './loopback.ts';
export { openBrowserUrl } from './open-browser.ts';
