'use strict';

/**
 * Minimal client for the Amego 光貿電子發票 API.
 * API document: https://invoice.amego.tw/api_doc/
 *
 * Every request is an application/x-www-form-urlencoded POST carrying four
 * fields:
 *
 *   invoice  賣方統一編號 (the account's seller tax ID)
 *   data     the payload, JSON-encoded
 *   time     unix timestamp, 10 digits
 *   sign     md5(data + time + app_key)
 *
 * The payload field names follow the MOF MIG (F0401 立發票 / F0501 作廢).
 * All of the mapping lives in buildInvoicePayload() below, so if Amego
 * revises a field name there is exactly one place to change.
 */

const crypto = require('node:crypto');

const TAX_RATE = 0.05;

const PATHS = {
  issue: '/json/f0401', // 開立發票（系統自動配號）
  void: '/json/f0501', // 作廢發票
  barcode: '/json/barcode', // 手機條碼驗證
};

/** md5(data + time + app_key), lower-case hex. */
function sign(data, time, appKey) {
  return crypto.createHash('md5').update(`${data}${time}${appKey}`, 'utf8').digest('hex');
}

/** Amego expects a 10-digit unix timestamp. */
function timestamp(now = Date.now()) {
  return Math.floor(now / 1000);
}

/**
 * Split a tax-inclusive TWD total into 銷售額 / 稅額 for 應稅 (TaxType 1).
 * The tax amount is rounded to the nearest dollar and the sales amount takes
 * the remainder, so SalesAmount + TaxAmount === TotalAmount exactly — the
 * invariant the MOF platform checks.
 */
function splitTaxInclusive(totalAmount) {
  const total = Math.round(Number(totalAmount));
  if (!Number.isFinite(total) || total <= 0) {
    throw new RangeError(`totalAmount must be a positive number, got ${totalAmount}`);
  }
  const taxAmount = Math.round(total - total / (1 + TAX_RATE));
  return { totalAmount: total, taxAmount, salesAmount: total - taxAmount };
}

/**
 * Build the F0401 payload from an order.
 *
 * @param {object} order
 * @param {string} order.id                 shop order number (OrderId)
 * @param {object} order.buyer              { name, email, phone }
 * @param {object} order.invoice            normalised by validation.normaliseInvoice()
 * @param {Array}  order.items              [{ description, quantity, unit_price }]
 */
function buildInvoicePayload(order) {
  const items = (order.items || []).map((item) => {
    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.unit_price) || 0;
    return {
      Description: String(item.description || '').slice(0, 256),
      Quantity: quantity,
      UnitPrice: unitPrice,
      Amount: Math.round(quantity * unitPrice),
      Remark: String(item.remark || '').slice(0, 40),
      TaxType: '1',
    };
  });

  if (items.length === 0) {
    throw new RangeError('order.items must not be empty');
  }

  const total = items.reduce((sum, item) => sum + item.Amount, 0);
  const { totalAmount, taxAmount, salesAmount } = splitTaxInclusive(total);

  const invoice = order.invoice || { type: 'member' };
  const buyer = order.buyer || {};

  const payload = {
    OrderId: String(order.id),
    BuyerIdentifier: '0000000000', // B2C default; replaced below for 公司戶
    BuyerName: String(buyer.name || '消費者').slice(0, 60),
    BuyerEmailAddress: String(buyer.email || ''),
    BuyerTelephoneNumber: String(buyer.phone || ''),
    BuyerAddress: String(buyer.address || ''),
    NPOBAN: '',
    PrintMark: 'N',
    CarrierType: '',
    CarrierId1: '',
    CarrierId2: '',
    TaxType: '1',
    SalesAmount: salesAmount,
    FreeTaxSalesAmount: 0,
    ZeroTaxSalesAmount: 0,
    TaxAmount: taxAmount,
    TotalAmount: totalAmount,
    ProductItem: items,
  };

  switch (invoice.type) {
    case 'company':
      // 三聯式：帶統編的發票必須列印，且不得使用載具或捐贈。
      payload.BuyerIdentifier = invoice.tax_id;
      payload.BuyerName = String(invoice.title || payload.BuyerName).slice(0, 60);
      payload.PrintMark = 'Y';
      break;

    case 'mobile':
      payload.CarrierType = '3J0002'; // 手機條碼
      payload.CarrierId1 = invoice.carrier_id;
      payload.CarrierId2 = invoice.carrier_id;
      break;

    case 'cert':
      payload.CarrierType = 'CQ0001'; // 自然人憑證條碼
      payload.CarrierId1 = invoice.carrier_id;
      payload.CarrierId2 = invoice.carrier_id;
      break;

    case 'donate':
      payload.NPOBAN = invoice.npoban;
      break;

    case 'member':
    default:
      // 會員載具：發票留存在 Amego，中獎時由加值中心通知。
      payload.CarrierType = 'EJ0113';
      payload.CarrierId1 = String(buyer.email || order.id);
      payload.CarrierId2 = String(buyer.email || order.id);
      break;
  }

  return payload;
}

class AmegoError extends Error {
  constructor(message, { code, response } = {}) {
    super(message);
    this.name = 'AmegoError';
    this.code = code;
    this.response = response;
  }
}

class AmegoClient {
  /**
   * @param {object} options
   * @param {string} options.apiBase   e.g. https://invoice-api.amego.tw
   * @param {string} options.sellerId  賣方統一編號
   * @param {string} options.appKey    APP KEY
   * @param {number} [options.timeoutMs]
   * @param {Function} [options.fetchImpl] injected in tests
   */
  constructor({ apiBase, sellerId, appKey, timeoutMs = 15000, fetchImpl = globalThis.fetch }) {
    if (!sellerId) throw new Error('AMEGO_INVOICE (賣方統一編號) is required');
    if (!appKey) throw new Error('AMEGO_APP_KEY is required');
    this.apiBase = String(apiBase || '').replace(/\/+$/, '');
    this.sellerId = sellerId;
    this.appKey = appKey;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  /** Sign and POST one payload; throws AmegoError when Amego reports code !== 0. */
  async call(apiPath, payload, { now = Date.now() } = {}) {
    const data = JSON.stringify(payload);
    const time = timestamp(now);
    const body = new URLSearchParams({
      invoice: this.sellerId,
      data,
      time: String(time),
      sign: sign(data, time, this.appKey),
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let response;
    try {
      response = await this.fetchImpl(`${this.apiBase}${apiPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      });
    } catch (error) {
      throw new AmegoError(`Amego request failed: ${error.message}`, { code: 'network' });
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AmegoError(`Amego returned a non-JSON response (HTTP ${response.status})`, {
        code: 'bad_response',
        response: text.slice(0, 500),
      });
    }

    if (Number(json.code) !== 0) {
      throw new AmegoError(json.msg || `Amego error code ${json.code}`, {
        code: json.code,
        response: json,
      });
    }

    return json;
  }

  /** 開立發票 (F0401). Resolves to the normalised invoice record. */
  async issueInvoice(order, options) {
    const payload = buildInvoicePayload(order);
    const result = await this.call(PATHS.issue, payload, options);
    return {
      invoice_number: result.invoice_number || result.InvoiceNumber || '',
      invoice_time: result.invoice_time || result.InvoiceTime || '',
      random_number: result.random_number || result.RandomNumber || '',
      total_amount: payload.TotalAmount,
      tax_amount: payload.TaxAmount,
      raw: result,
    };
  }

  /**
   * 作廢發票 (F0501).
   * @param {object} params { invoiceNumber, invoiceDate: 'YYYYMMDD', reason }
   */
  async voidInvoice({ invoiceNumber, invoiceDate, reason = '訂單取消' }, options) {
    const payload = {
      CancelInvoiceNumber: String(invoiceNumber),
      InvoiceDate: String(invoiceDate),
      CancelReason: String(reason).slice(0, 20),
    };
    return this.call(PATHS.void, payload, options);
  }

  /** 手機條碼驗證 — confirms the barcode exists before an invoice is issued. */
  async checkBarcode(barcode, options) {
    return this.call(PATHS.barcode, { BarCode: String(barcode) }, options);
  }
}

module.exports = {
  AmegoClient,
  AmegoError,
  PATHS,
  TAX_RATE,
  sign,
  timestamp,
  splitTaxInclusive,
  buildInvoicePayload,
};
