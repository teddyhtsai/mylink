'use strict';

/**
 * Checkout + e-invoice API for the single-page course (course.html).
 *
 *   POST /api/orders               報名並建立訂單（回傳付款方式）
 *   GET  /api/orders/:id?token=…   買家查詢自己的訂單與發票號碼
 *   POST /api/orders/:id/pay       [admin] 確認收款並開立發票
 *   POST /api/orders/:id/void      [admin] 作廢發票
 *   GET  /api/orders               [admin] 訂單清單
 *   GET  /api/courses              課程與售價
 *   GET  /api/health
 *
 * Admin routes need `Authorization: Bearer $ADMIN_TOKEN`.
 */

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const config = require('./config');
const { AmegoClient, AmegoError, splitTaxInclusive } = require('./amego');
const { getCourse, listCourses } = require('./courses');
const { OrderStore } = require('./orders');
const { normaliseInvoice, isEmail } = require('./validation');

const MAX_BODY_BYTES = 32 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (origin && config.allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('request body must be JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function isAdmin(req) {
  if (!config.adminToken) return false;
  const header = req.headers.authorization || '';
  const supplied = Buffer.from(
    header.startsWith('Bearer ') ? header.slice(7) : String(req.headers['x-admin-token'] || ''),
  );
  const expected = Buffer.from(config.adminToken);
  if (supplied.length !== expected.length) return false;
  return crypto.timingSafeEqual(supplied, expected);
}

function paymentInstructions(order) {
  const { payment } = config;
  return {
    amount: order.total_amount,
    currency: 'TWD',
    reference: order.id, // ask the buyer to put the order id in the transfer memo
    bank_name: payment.bankName,
    bank_code: payment.bankCode,
    bank_account: payment.bankAccount,
    bank_holder: payment.bankHolder,
    checkout_url: payment.checkoutUrl,
    contact_email: payment.contactEmail,
  };
}

/** What a buyer is allowed to see about their own order. */
function publicOrder(order) {
  return {
    id: order.id,
    status: order.status,
    course_id: order.course_id,
    course_name: order.course_name,
    quantity: order.quantity,
    total_amount: order.total_amount,
    created_at: order.created_at,
    invoice: order.invoice_result
      ? {
          invoice_number: order.invoice_result.invoice_number,
          invoice_time: order.invoice_result.invoice_time,
          random_number: order.invoice_result.random_number,
          status: order.invoice_result.status || 'issued',
        }
      : null,
  };
}

function createApp({ store, amego } = {}) {
  const orders = store || new OrderStore(config.dataDir);

  /** Lazily built so the process can boot (and serve the page) without keys. */
  let amegoClient = amego;
  function getAmego() {
    if (amegoClient !== undefined) return amegoClient;
    if (!config.amego.enabled) {
      amegoClient = null;
      return amegoClient;
    }
    if (!config.amego.sellerId || !config.amego.appKey) {
      throw new AmegoError('尚未設定 AMEGO_INVOICE / AMEGO_APP_KEY，無法開立發票。', {
        code: 'not_configured',
      });
    }
    amegoClient = new AmegoClient({
      apiBase: config.amego.apiBase,
      sellerId: config.amego.sellerId,
      appKey: config.amego.appKey,
      timeoutMs: config.amego.timeoutMs,
    });
    return amegoClient;
  }

  async function issueInvoiceFor(order) {
    const client = getAmego();
    if (!client) {
      // Dry run: exercise the whole flow with no Amego account configured.
      const { taxAmount } = splitTaxInclusive(order.total_amount);
      return {
        invoice_number: `DRYRUN-${order.id}`,
        invoice_time: new Date().toISOString(),
        random_number: '0000',
        total_amount: order.total_amount,
        tax_amount: taxAmount,
        dry_run: true,
      };
    }
    return client.issueInvoice({
      id: order.id,
      buyer: order.buyer,
      invoice: order.invoice,
      items: order.items,
    });
  }

  async function handleCreateOrder(req, res) {
    const body = await readJsonBody(req);

    const course = getCourse(String(body.course_id || ''));
    if (!course) return sendJson(res, 400, { error: '課程不存在', field: 'course_id' });

    const quantity = Number.parseInt(body.quantity, 10) || 1;
    if (quantity < 1 || quantity > course.max_quantity) {
      return sendJson(res, 400, {
        error: `報名人數需介於 1 ～ ${course.max_quantity} 之間`,
        field: 'quantity',
      });
    }

    const buyer = {
      name: String(body.buyer?.name || '').trim().slice(0, 60),
      email: String(body.buyer?.email || '').trim().slice(0, 120),
      phone: String(body.buyer?.phone || '').trim().slice(0, 30),
    };
    if (!buyer.name) return sendJson(res, 400, { error: '請填寫姓名', field: 'buyer.name' });
    if (!isEmail(buyer.email)) {
      return sendJson(res, 400, { error: 'Email 格式不正確', field: 'buyer.email' });
    }

    const invoice = normaliseInvoice(body.invoice);
    if (!invoice.ok) return sendJson(res, 400, { error: invoice.message, field: invoice.field });

    const totalAmount = course.price * quantity;
    const order = await orders.create({
      course_id: course.id,
      course_name: course.name,
      quantity,
      unit_price: course.price,
      total_amount: totalAmount,
      buyer,
      invoice: invoice.value,
      note: String(body.note || '').slice(0, 500),
      items: [
        {
          description: course.invoice_description,
          quantity,
          unit_price: course.price,
        },
      ],
    });

    return sendJson(res, 201, {
      order: publicOrder(order),
      access_token: order.access_token,
      payment: paymentInstructions(order),
    });
  }

  async function handleGetOrder(req, res, orderId, url) {
    const order = await orders.get(orderId);
    if (!order) return sendJson(res, 404, { error: '找不到訂單' });

    const token = url.searchParams.get('token') || '';
    if (!isAdmin(req)) {
      const expected = Buffer.from(order.access_token);
      const supplied = Buffer.from(token);
      if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
        return sendJson(res, 403, { error: '訂單查詢碼不正確' });
      }
    }
    return sendJson(res, 200, { order: publicOrder(order) });
  }

  /** Confirm payment, then issue the invoice. Idempotent per order. */
  async function handlePayOrder(req, res, orderId) {
    const order = await orders.get(orderId);
    if (!order) return sendJson(res, 404, { error: '找不到訂單' });
    if (order.invoice_result && order.invoice_result.status !== 'void') {
      return sendJson(res, 200, { order: publicOrder(order), already_issued: true });
    }

    let result;
    try {
      result = await issueInvoiceFor(order);
    } catch (error) {
      if (error instanceof AmegoError) {
        await orders.update(orderId, {
          status: 'paid',
          invoice_error: { code: error.code, message: error.message, at: new Date().toISOString() },
        });
        return sendJson(res, 502, { error: `開立發票失敗：${error.message}`, code: error.code });
      }
      throw error;
    }

    const updated = await orders.update(orderId, {
      status: 'completed',
      paid_at: order.paid_at || new Date().toISOString(),
      invoice_error: null,
      invoice_result: { ...result, status: 'issued' },
    });
    return sendJson(res, 200, { order: publicOrder(updated) });
  }

  async function handleVoidInvoice(req, res, orderId) {
    const body = await readJsonBody(req);
    const order = await orders.get(orderId);
    if (!order) return sendJson(res, 404, { error: '找不到訂單' });
    if (!order.invoice_result || order.invoice_result.status === 'void') {
      return sendJson(res, 400, { error: '此訂單沒有可作廢的發票' });
    }

    let client;
    try {
      client = getAmego();
    } catch (error) {
      if (error instanceof AmegoError) return sendJson(res, 502, { error: error.message, code: error.code });
      throw error;
    }
    if (client) {
      const issuedAt = new Date(order.invoice_result.invoice_time || order.updated_at);
      const invoiceDate = Number.isNaN(issuedAt.valueOf())
        ? ''
        : `${issuedAt.getFullYear()}${String(issuedAt.getMonth() + 1).padStart(2, '0')}${String(issuedAt.getDate()).padStart(2, '0')}`;
      try {
        await client.voidInvoice({
          invoiceNumber: order.invoice_result.invoice_number,
          invoiceDate,
          reason: String(body.reason || '訂單取消'),
        });
      } catch (error) {
        if (error instanceof AmegoError) {
          return sendJson(res, 502, { error: `作廢發票失敗：${error.message}`, code: error.code });
        }
        throw error;
      }
    }

    const updated = await orders.update(orderId, {
      status: 'cancelled',
      invoice_result: { ...order.invoice_result, status: 'void' },
    });
    return sendJson(res, 200, { order: publicOrder(updated) });
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;
    const method = req.method;

    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        amego_configured: Boolean(config.amego.enabled && config.amego.sellerId && config.amego.appKey),
        admin_configured: Boolean(config.adminToken),
      });
    }

    if (pathname === '/api/courses' && method === 'GET') {
      return sendJson(res, 200, { courses: listCourses(), payment: { checkout_url: config.payment.checkoutUrl } });
    }

    if (pathname === '/api/orders' && method === 'POST') return handleCreateOrder(req, res);

    if (pathname === '/api/orders' && method === 'GET') {
      if (!isAdmin(req)) return sendJson(res, 401, { error: 'unauthorized' });
      return sendJson(res, 200, { orders: await orders.list() });
    }

    const orderMatch = pathname.match(/^\/api\/orders\/([A-Za-z0-9-]{6,32})(\/pay|\/void)?$/);
    if (orderMatch) {
      const [, orderId, action] = orderMatch;
      if (!action && method === 'GET') return handleGetOrder(req, res, orderId, url);
      if (action === '/pay' && method === 'POST') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: 'unauthorized' });
        return handlePayOrder(req, res, orderId);
      }
      if (action === '/void' && method === 'POST') {
        if (!isAdmin(req)) return sendJson(res, 401, { error: 'unauthorized' });
        return handleVoidInvoice(req, res, orderId);
      }
      return sendJson(res, 405, { error: 'method not allowed' });
    }

    return sendJson(res, 404, { error: 'not found' });
  }

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(res, 405, { error: 'method not allowed' });
    }
    const decoded = decodeURIComponent(url.pathname);
    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    const target = path.resolve(config.rootDir, relative);
    if (target !== config.rootDir && !target.startsWith(config.rootDir + path.sep)) {
      return sendJson(res, 403, { error: 'forbidden' });
    }

    let stat;
    try {
      stat = await fsp.stat(target);
    } catch {
      return sendJson(res, 404, { error: 'not found' });
    }
    if (stat.isDirectory()) return sendJson(res, 404, { error: 'not found' });

    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
    });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(target).pipe(res);
  }

  return async function handler(req, res) {
    applyCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (config.serveStatic) return await serveStatic(req, res, url);
      return sendJson(res, 404, { error: 'not found' });
    } catch (error) {
      const status = error.status || 500;
      if (status >= 500) console.error('[course-api]', error);
      return sendJson(res, status, { error: status >= 500 ? 'internal error' : error.message });
    }
  };
}

function start() {
  const server = http.createServer(createApp());
  server.listen(config.port, config.host, () => {
    console.log(`course API listening on http://${config.host}:${config.port}`);
    if (!config.amego.sellerId || !config.amego.appKey) {
      console.log('  AMEGO_INVOICE / AMEGO_APP_KEY not set — set AMEGO_ENABLED=0 for a dry run.');
    }
    if (!config.adminToken) console.log('  ADMIN_TOKEN not set — admin routes are disabled.');
  });
  return server;
}

if (require.main === module) start();

module.exports = { createApp, start };
