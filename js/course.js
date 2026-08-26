/**
 * Course page behaviour: pricing, invoice-field toggling, client-side
 * validation, checkout and order lookup.
 *
 * The server re-validates and re-prices everything (server/index.js); the
 * checks here exist so the buyer sees a mistake before submitting.
 */
(function () {
  'use strict';

  var config = window.COURSE_CONFIG || {};
  var apiBase = (config.apiBase || '').replace(/\/+$/, '');
  var courseId = config.courseId || 'claude-oneday';
  var STORAGE_KEY = 'mylink.course.lastOrder';

  var form = document.getElementById('enroll-form');
  var submitButton = document.getElementById('submit-button');
  var formError = document.getElementById('form-error');
  var result = document.getElementById('enroll-result');
  var lookupForm = document.getElementById('lookup-form');
  var lookupResult = document.getElementById('lookup-result');
  var quantitySelect = document.getElementById('quantity');

  var unitPrice = 3600; // replaced by /api/courses when the API is reachable
  var maxQuantity = 5;

  /* Helpers
  –––––––––––––––––––––––––––––––––––––––––––––––––– */

  function api(path) {
    return apiBase + path;
  }

  function twd(amount) {
    return 'NT$ ' + Number(amount).toLocaleString('zh-TW');
  }

  function selectedInvoiceType() {
    var checked = form.querySelector('input[name="invoice_type"]:checked');
    return checked ? checked.value : 'member';
  }

  function clearErrors() {
    Array.prototype.forEach.call(form.querySelectorAll('.field-error'), function (node) {
      node.hidden = true;
      node.textContent = '';
    });
    formError.hidden = true;
    formError.textContent = '';
  }

  function showFieldError(field, message) {
    // Two fields share invoice.carrier_id — target the visible one.
    var candidates = form.querySelectorAll('[data-error-for="' + field + '"]');
    var node = null;
    Array.prototype.forEach.call(candidates, function (candidate) {
      var wrapper = candidate.closest('[data-invoice-field]');
      if (!node && (!wrapper || !wrapper.hidden)) node = candidate;
    });
    if (!node) {
      showFormError(message);
      return;
    }
    node.textContent = message;
    node.hidden = false;
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function showFormError(message) {
    formError.textContent = message;
    formError.hidden = false;
    formError.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderDefinitions(container, rows) {
    container.textContent = '';
    var list = document.createElement('dl');
    rows.forEach(function (row) {
      if (row[1] === undefined || row[1] === null || row[1] === '') return;
      var dt = document.createElement('dt');
      dt.textContent = row[0];
      var dd = document.createElement('dd');
      dd.textContent = row[1];
      list.appendChild(dt);
      list.appendChild(dd);
    });
    container.appendChild(list);
    container.hidden = false;
  }

  /* Validation (mirrors server/validation.js)
  –––––––––––––––––––––––––––––––––––––––––––––––––– */

  function isValidTaxId(value) {
    if (!/^[0-9]{8}$/.test(value)) return false;
    var weights = [1, 2, 1, 2, 1, 2, 4, 1];
    var sum = 0;
    for (var i = 0; i < 8; i += 1) {
      var product = Number(value[i]) * weights[i];
      sum += Math.floor(product / 10) + (product % 10);
    }
    if (sum % 5 === 0) return true;
    return value[6] === '7' && (sum + 1) % 5 === 0;
  }

  /** @returns {{invoice: object} | {field: string, message: string}} */
  function buildInvoice() {
    var type = selectedInvoiceType();

    if (type === 'mobile') {
      var barcode = document.getElementById('carrier-mobile').value.trim().toUpperCase();
      if (!/^\/[0-9A-Z+\-.]{7}$/.test(barcode)) {
        return { field: 'invoice.carrier_id', message: '手機條碼格式錯誤，應為 / 開頭共 8 碼。' };
      }
      return { invoice: { type: type, carrier_id: barcode } };
    }

    if (type === 'cert') {
      var cert = document.getElementById('carrier-cert').value.trim().toUpperCase();
      if (!/^[A-Z]{2}[0-9]{14}$/.test(cert)) {
        return { field: 'invoice.carrier_id', message: '自然人憑證條碼應為 2 碼英文加 14 碼數字。' };
      }
      return { invoice: { type: type, carrier_id: cert } };
    }

    if (type === 'donate') {
      var npoban = document.getElementById('npoban').value.trim();
      if (!/^[0-9]{3,7}$/.test(npoban)) {
        return { field: 'invoice.npoban', message: '捐贈碼應為 3～7 碼數字。' };
      }
      return { invoice: { type: type, npoban: npoban } };
    }

    if (type === 'company') {
      var taxId = document.getElementById('tax-id').value.trim();
      var title = document.getElementById('invoice-title').value.trim();
      if (!isValidTaxId(taxId)) {
        return { field: 'invoice.tax_id', message: '統一編號檢核碼錯誤，請再確認一次。' };
      }
      if (!title) {
        return { field: 'invoice.title', message: '請填寫發票抬頭。' };
      }
      return { invoice: { type: type, tax_id: taxId, title: title } };
    }

    return { invoice: { type: 'member' } };
  }

  /* Pricing + field toggling
  –––––––––––––––––––––––––––––––––––––––––––––––––– */

  function updateTotal() {
    var quantity = Number(quantitySelect.value) || 1;
    var target = document.querySelector('[data-total-amount]');
    if (target) target.textContent = twd(unitPrice * quantity);
  }

  function updateInvoiceFields() {
    var type = selectedInvoiceType();
    Array.prototype.forEach.call(document.querySelectorAll('[data-invoice-field]'), function (node) {
      node.hidden = node.getAttribute('data-invoice-field') !== type;
    });
  }

  function applyCourse(course) {
    if (!course) return;
    unitPrice = Number(course.price) || unitPrice;
    maxQuantity = Number(course.max_quantity) || maxQuantity;

    var priceLabel = document.querySelector('[data-course-price]');
    if (priceLabel) priceLabel.textContent = Number(unitPrice).toLocaleString('zh-TW');

    var current = quantitySelect.value;
    quantitySelect.textContent = '';
    for (var i = 1; i <= Math.min(maxQuantity, 10); i += 1) {
      var option = document.createElement('option');
      option.value = String(i);
      option.textContent = i + ' 人';
      quantitySelect.appendChild(option);
    }
    quantitySelect.value = Number(current) <= maxQuantity ? current : '1';
    updateTotal();
  }

  /* Checkout
  –––––––––––––––––––––––––––––––––––––––––––––––––– */

  function renderReceipt(order, token, payment) {
    var rows = [
      ['訂單編號', order.id],
      ['課程', order.course_name],
      ['報名人數', order.quantity + ' 人'],
      ['應付金額', twd(order.total_amount) + '（含稅）'],
      ['查詢碼', token],
    ];

    if (payment) {
      if (payment.checkout_url) rows.push(['線上付款', payment.checkout_url]);
      if (payment.bank_name || payment.bank_account) {
        rows.push(['匯款銀行', [payment.bank_code, payment.bank_name].filter(Boolean).join(' ')]);
        rows.push(['匯款帳號', payment.bank_account]);
        rows.push(['戶名', payment.bank_holder]);
      }
      rows.push(['匯款備註', payment.reference + '（請務必填寫，用來核對款項）']);
      if (payment.contact_email) rows.push(['聯絡信箱', payment.contact_email]);
    }

    renderDefinitions(result, rows);

    var note = document.createElement('p');
    note.textContent = '款項確認後，電子發票會依你選擇的方式開立，並與上課連結一起寄到你的信箱。請保留訂單編號與查詢碼。';
    result.appendChild(note);

    if (payment && payment.checkout_url) {
      var link = document.createElement('a');
      link.className = 'button button-submit';
      link.href = payment.checkout_url;
      link.rel = 'noopener';
      link.textContent = '前往付款';
      result.appendChild(link);
    }
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    clearErrors();

    var name = document.getElementById('buyer-name').value.trim();
    var email = document.getElementById('buyer-email').value.trim();
    var phone = document.getElementById('buyer-phone').value.trim();

    if (!name) return showFieldError('buyer.name', '請填寫姓名。');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return showFieldError('buyer.email', 'Email 格式不正確。');
    }

    var invoice = buildInvoice();
    if (invoice.field) return showFieldError(invoice.field, invoice.message);

    var payload = {
      course_id: courseId,
      quantity: Number(quantitySelect.value) || 1,
      buyer: { name: name, email: email, phone: phone },
      invoice: invoice.invoice,
      note: document.getElementById('note').value.trim(),
    };

    submitButton.disabled = true;
    submitButton.textContent = '送出中…';

    fetch(api('/api/orders'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (response) {
        return response.json().then(function (body) {
          return { ok: response.ok, body: body };
        });
      })
      .then(function (outcome) {
        if (!outcome.ok) {
          if (outcome.body.field) showFieldError(outcome.body.field, outcome.body.error);
          else showFormError(outcome.body.error || '報名失敗，請稍後再試。');
          return;
        }

        var order = outcome.body.order;
        try {
          window.localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({ id: order.id, token: outcome.body.access_token }),
          );
        } catch (error) {
          /* private browsing — the receipt on screen still has both values */
        }

        form.hidden = true;
        renderReceipt(order, outcome.body.access_token, outcome.body.payment);
        prefillLookup();
        result.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch(function () {
        showFormError('目前無法連線到報名系統。' + (config.fallbackContact || ''));
      })
      .then(function () {
        submitButton.disabled = false;
        submitButton.textContent = '送出報名';
      });
  });

  /* Order lookup
  –––––––––––––––––––––––––––––––––––––––––––––––––– */

  function prefillLookup() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
      if (!saved) return;
      document.getElementById('lookup-order').value = saved.id || '';
      document.getElementById('lookup-token').value = saved.token || '';
    } catch (error) {
      /* nothing saved */
    }
  }

  var STATUS_LABEL = {
    pending_payment: '待付款',
    paid: '已付款，發票開立中',
    completed: '已完成，發票已開立',
    cancelled: '已取消',
  };

  lookupForm.addEventListener('submit', function (event) {
    event.preventDefault();
    var orderId = document.getElementById('lookup-order').value.trim();
    var token = document.getElementById('lookup-token').value.trim();
    if (!orderId || !token) {
      renderDefinitions(lookupResult, [['查詢失敗', '請同時填寫訂單編號與查詢碼。']]);
      return;
    }

    fetch(api('/api/orders/' + encodeURIComponent(orderId) + '?token=' + encodeURIComponent(token)))
      .then(function (response) {
        return response.json().then(function (body) {
          return { ok: response.ok, body: body };
        });
      })
      .then(function (outcome) {
        if (!outcome.ok) {
          renderDefinitions(lookupResult, [['查詢失敗', outcome.body.error || '請確認訂單編號與查詢碼。']]);
          return;
        }
        var order = outcome.body.order;
        var rows = [
          ['訂單編號', order.id],
          ['課程', order.course_name],
          ['金額', twd(order.total_amount)],
          ['狀態', STATUS_LABEL[order.status] || order.status],
        ];
        if (order.invoice) {
          rows.push(['發票號碼', order.invoice.invoice_number]);
          rows.push(['發票狀態', order.invoice.status === 'void' ? '已作廢' : '已開立']);
        }
        renderDefinitions(lookupResult, rows);
      })
      .catch(function () {
        renderDefinitions(lookupResult, [['查詢失敗', '目前無法連線到報名系統，請稍後再試。']]);
      });
  });

  /* Boot
  –––––––––––––––––––––––––––––––––––––––––––––––––– */

  Array.prototype.forEach.call(form.querySelectorAll('input[name="invoice_type"]'), function (radio) {
    radio.addEventListener('change', function () {
      updateInvoiceFields();
      clearErrors();
    });
  });
  quantitySelect.addEventListener('change', updateTotal);

  updateInvoiceFields();
  updateTotal();
  prefillLookup();

  fetch(api('/api/courses'))
    .then(function (response) {
      return response.ok ? response.json() : null;
    })
    .then(function (body) {
      if (!body) return;
      applyCourse(
        body.courses.filter(function (course) {
          return course.id === courseId;
        })[0],
      );
    })
    .catch(function () {
      /* API not reachable (e.g. static preview) — the page keeps its defaults */
    });
})();
