'use strict';

/**
 * Runtime configuration, read from environment variables.
 * See .env.example for the full list.
 */

const path = require('node:path');

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function list(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const rootDir = path.resolve(__dirname, '..');

const config = {
  rootDir,
  port: int(process.env.PORT, 8787),
  host: process.env.HOST || '0.0.0.0',

  // Serve the static LittleLink site (index.html / course.html) from the same
  // process. Handy for local development; turn off when the site is on
  // GitHub Pages and only the API runs here.
  serveStatic: bool(process.env.SERVE_STATIC, true),

  // Browsers that may call the API. Empty list => same-origin only.
  allowedOrigins: list(process.env.ALLOWED_ORIGINS),

  dataDir: process.env.DATA_DIR || path.join(rootDir, 'data'),

  // Shared secret for the admin endpoints (mark paid / issue / void).
  adminToken: process.env.ADMIN_TOKEN || '',

  amego: {
    // Production API host. The document site is https://invoice.amego.tw/api_doc/
    apiBase: process.env.AMEGO_API_BASE || 'https://invoice-api.amego.tw',
    // 賣方統一編號 (the seller's tax ID registered with Amego).
    sellerId: process.env.AMEGO_INVOICE || '',
    // APP KEY from 光貿後台 › 基本資料 › 公司資料 › API 資訊.
    appKey: process.env.AMEGO_APP_KEY || '',
    timeoutMs: int(process.env.AMEGO_TIMEOUT_MS, 15000),
    // When false the Amego call is skipped and a fake invoice number is
    // returned, so the whole flow can be exercised without a live account.
    enabled: bool(process.env.AMEGO_ENABLED, true),
  },

  payment: {
    bankName: process.env.PAYMENT_BANK_NAME || '',
    bankCode: process.env.PAYMENT_BANK_CODE || '',
    bankAccount: process.env.PAYMENT_BANK_ACCOUNT || '',
    bankHolder: process.env.PAYMENT_BANK_HOLDER || '',
    // Optional hosted checkout link (LINE Pay / Stripe / 綠界 …).
    checkoutUrl: process.env.PAYMENT_CHECKOUT_URL || '',
    contactEmail: process.env.PAYMENT_CONTACT_EMAIL || '',
  },
};

module.exports = config;
