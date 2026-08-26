'use strict';

/**
 * Validation helpers for the fields the Ministry of Finance (財政部) cares
 * about: 統一編號, 載具, 捐贈碼. Amego rejects an invoice that carries a
 * malformed value, so everything is checked before the API call is made.
 *
 * The same rules are mirrored in js/course.js so the buyer gets immediate
 * feedback in the browser; this module is the authority.
 */

const MOBILE_BARCODE = /^\/[0-9A-Z+\-.]{7}$/;
const NATURAL_PERSON_CERT = /^[A-Z]{2}[0-9]{14}$/;
const NPOBAN = /^[0-9]{3,7}$/;
const TAX_ID = /^[0-9]{8}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * 統一編號 checksum, per 財政部's rule set (the 2023 revision where a "7" in
 * the 7th position may carry the extra 1).
 */
function isValidTaxId(value) {
  if (!TAX_ID.test(String(value || ''))) return false;
  const digits = String(value).split('').map(Number);
  const weights = [1, 2, 1, 2, 1, 2, 4, 1];

  let sum = 0;
  for (let i = 0; i < 8; i += 1) {
    const product = digits[i] * weights[i];
    sum += Math.floor(product / 10) + (product % 10);
  }

  if (sum % 5 === 0) return true;
  // A 7 in the 7th digit contributes either 0 or 1 to the checksum.
  return digits[6] === 7 && (sum + 1) % 5 === 0;
}

const isMobileBarcode = (value) => MOBILE_BARCODE.test(String(value || ''));
const isNaturalPersonCert = (value) => NATURAL_PERSON_CERT.test(String(value || ''));
const isNpoban = (value) => NPOBAN.test(String(value || ''));
const isEmail = (value) => EMAIL.test(String(value || ''));

/**
 * Normalise + validate the invoice block posted by the course page.
 *
 * Accepted shapes:
 *   { type: 'mobile',   carrier_id: '/ABC+123' }  手機條碼載具
 *   { type: 'cert',     carrier_id: 'AB12345678901234' }  自然人憑證載具
 *   { type: 'member'  }                            會員載具 (Amego 存證)
 *   { type: 'donate',   npoban: '25885' }          捐贈
 *   { type: 'company',  tax_id: '12345678', title: '光貿股份有限公司' }  三聯式
 *
 * @returns {{ok: true, value: object} | {ok: false, field: string, message: string}}
 */
function normaliseInvoice(input) {
  const raw = input && typeof input === 'object' ? input : {};
  const type = String(raw.type || 'member').trim();

  const fail = (field, message) => ({ ok: false, field, message });

  switch (type) {
    case 'member':
      return { ok: true, value: { type } };

    case 'mobile': {
      const carrierId = String(raw.carrier_id || '').trim().toUpperCase();
      if (!isMobileBarcode(carrierId)) {
        return fail('invoice.carrier_id', '手機條碼格式錯誤，應為 / 開頭共 8 碼（可用 0-9 A-Z + - .）。');
      }
      return { ok: true, value: { type, carrier_id: carrierId } };
    }

    case 'cert': {
      const carrierId = String(raw.carrier_id || '').trim().toUpperCase();
      if (!isNaturalPersonCert(carrierId)) {
        return fail('invoice.carrier_id', '自然人憑證條碼格式錯誤，應為 2 碼英文加 14 碼數字。');
      }
      return { ok: true, value: { type, carrier_id: carrierId } };
    }

    case 'donate': {
      const npoban = String(raw.npoban || '').trim();
      if (!isNpoban(npoban)) {
        return fail('invoice.npoban', '捐贈碼格式錯誤，應為 3～7 碼數字。');
      }
      return { ok: true, value: { type, npoban } };
    }

    case 'company': {
      const taxId = String(raw.tax_id || '').trim();
      const title = String(raw.title || '').trim();
      if (!isValidTaxId(taxId)) {
        return fail('invoice.tax_id', '統一編號檢核碼錯誤，請確認 8 碼數字是否正確。');
      }
      if (!title) {
        return fail('invoice.title', '請填寫發票抬頭（公司名稱）。');
      }
      return { ok: true, value: { type, tax_id: taxId, title: title.slice(0, 60) } };
    }

    default:
      return fail('invoice.type', `不支援的發票類型：${type}`);
  }
}

module.exports = {
  isValidTaxId,
  isMobileBarcode,
  isNaturalPersonCert,
  isNpoban,
  isEmail,
  normaliseInvoice,
};
