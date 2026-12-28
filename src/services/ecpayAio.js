const crypto = require('crypto');

const PAYMENT_PATH = '/Cashier/AioCheckOut/V5';
const QUERY_PATH = '/Cashier/QueryTradeInfo/V5';

class EcpayError extends Error {
  constructor(code, message, statusCode = 502, retryAfterSeconds = null) {
    super(message);
    this.name = 'EcpayError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function getConfig() {
  const merchantId = process.env.ECPAY_MERCHANT_ID;
  const hashKey = process.env.ECPAY_HASH_KEY;
  const hashIv = process.env.ECPAY_HASH_IV;

  if (!merchantId || !hashKey || !hashIv) {
    throw new EcpayError(
      'ECPAY_NOT_CONFIGURED',
      '尚未設定完整的 ECPay 商店資訊',
      503
    );
  }

  const environment = (process.env.ECPAY_ENV || 'staging').toLowerCase();
  if (!['stage', 'staging', 'production', 'prod'].includes(environment)) {
    throw new EcpayError('ECPAY_ENV_INVALID', 'ECPay 環境設定無效', 503);
  }

  const isProduction = environment === 'production' || environment === 'prod';
  const host = isProduction
    ? 'https://payment.ecpay.com.tw'
    : 'https://payment-stage.ecpay.com.tw';
  const baseUrl = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3001}`)
    .replace(/\/+$/, '');
  const returnUrl = process.env.ECPAY_RETURN_URL || `${baseUrl}/ecpay/notify`;

  let parsedReturnUrl;
  try {
    parsedReturnUrl = new URL(returnUrl);
  } catch (_error) {
    throw new EcpayError('ECPAY_RETURN_URL_INVALID', 'ECPay ReturnURL 設定無效', 503);
  }
  if (!['http:', 'https:'].includes(parsedReturnUrl.protocol)) {
    throw new EcpayError('ECPAY_RETURN_URL_INVALID', 'ECPay ReturnURL 必須使用 HTTP 或 HTTPS', 503);
  }

  return { merchantId, hashKey, hashIv, host, baseUrl, returnUrl };
}

function ecpayUrlEncode(source) {
  let encoded = encodeURIComponent(source)
    .replace(/%20/g, '+')
    .replace(/~/g, '%7e')
    .replace(/'/g, '%27')
    .toLowerCase();

  const replacements = {
    '%2d': '-',
    '%5f': '_',
    '%2e': '.',
    '%21': '!',
    '%2a': '*',
    '%28': '(',
    '%29': ')'
  };

  for (const [from, to] of Object.entries(replacements)) {
    encoded = encoded.replaceAll(from, to);
  }
  return encoded;
}

function generateCheckMacValue(params, hashKey, hashIv) {
  const keys = Object.keys(params)
    .filter(key => key.toLowerCase() !== 'checkmacvalue')
    .sort((left, right) => {
      const a = left.toLowerCase();
      const b = right.toLowerCase();
      return a < b ? -1 : a > b ? 1 : 0;
    });
  const values = keys.map(key => `${key}=${params[key]}`).join('&');
  const source = `HashKey=${hashKey}&${values}&HashIV=${hashIv}`;
  return crypto.createHash('sha256').update(ecpayUrlEncode(source), 'utf8').digest('hex').toUpperCase();
}

function verifyCheckMacValue(params, hashKey, hashIv) {
  const received = params.CheckMacValue;
  if (typeof received !== 'string') return false;

  const expected = generateCheckMacValue(params, hashKey, hashIv);
  const receivedBuffer = Buffer.from(received, 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  return receivedBuffer.length === expectedBuffer.length
    && crypto.timingSafeEqual(receivedBuffer, expectedBuffer);
}

function getTaipeiTradeDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date()).reduce((result, part) => {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});

  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

function makeMerchantTradeNo(orderId) {
  const merchantTradeNo = String(orderId).replace(/-/g, '').slice(0, 20).toUpperCase();
  if (!/^[A-Za-z0-9]{1,20}$/.test(merchantTradeNo)) {
    throw new EcpayError('INVALID_ORDER_NUMBER', '訂單編號無法用於 ECPay 交易', 400);
  }
  return merchantTradeNo;
}

function cleanItemName(value) {
  return String(value)
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[#&<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function createPaymentForm(order, items) {
  const config = getConfig();
  const merchantTradeNo = makeMerchantTradeNo(order.id);
  const itemName = Array.from(items
    .map(item => `${cleanItemName(item.product_name)} x${item.quantity}`)
    .filter(value => !/^ x\d+$/.test(value))
    .join('#')
  ).slice(0, 200).join('');

  if (!Number.isSafeInteger(order.total_amount) || order.total_amount <= 0 || !itemName) {
    throw new EcpayError('INVALID_ORDER', '訂單金額或商品資料無法建立付款', 400);
  }

  const clientBackUrl = new URL(`/orders/${encodeURIComponent(order.id)}?payment=returned`, config.baseUrl).toString();
  const params = {
    MerchantID: config.merchantId,
    MerchantTradeNo: merchantTradeNo,
    MerchantTradeDate: getTaipeiTradeDate(),
    PaymentType: 'aio',
    TotalAmount: String(order.total_amount),
    TradeDesc: 'Flower Life Order',
    ItemName: itemName,
    ReturnURL: config.returnUrl,
    // QueryTradeInfo documents offline methods (ATM/CVS/BARCODE/BNPL) as
    // requiring Server Notify, which this local-only app cannot receive.
    // Restrict checkout to credit card payments that can be verified by query.
    // Source: https://developers.ecpay.com.tw/2890.md
    ChoosePayment: 'Credit',
    EncryptType: '1',
    ClientBackURL: clientBackUrl
  };
  params.CheckMacValue = generateCheckMacValue(params, config.hashKey, config.hashIv);

  return {
    paymentUrl: `${config.host}${PAYMENT_PATH}`,
    fields: params
  };
}

function parseQueryResponse(responseText) {
  const result = {};
  for (const [key, value] of new URLSearchParams(responseText)) {
    result[key] = value;
  }
  return result;
}

async function queryTrade(merchantTradeNo) {
  const config = getConfig();
  const params = {
    MerchantID: config.merchantId,
    MerchantTradeNo: merchantTradeNo,
    TimeStamp: String(Math.floor(Date.now() / 1000))
  };
  params.CheckMacValue = generateCheckMacValue(params, config.hashKey, config.hashIv);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(`${config.host}${QUERY_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: controller.signal
    });
  } catch (_error) {
    throw new EcpayError('ECPAY_UNAVAILABLE', '目前無法連線至 ECPay，請稍後再查詢', 502);
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 403) {
    throw new EcpayError(
      'ECPAY_RATE_LIMITED',
      'ECPay 查詢頻率過高，請等待 30 分鐘後再試',
      429,
      30 * 60
    );
  }
  if (!response.ok) {
    throw new EcpayError('ECPAY_QUERY_FAILED', 'ECPay 查詢失敗，請稍後再試', 502);
  }

  let result;
  try {
    result = parseQueryResponse(await response.text());
  } catch (_error) {
    throw new EcpayError('ECPAY_RESPONSE_INVALID', 'ECPay 回傳格式無法驗證', 502);
  }

  if (!verifyCheckMacValue(result, config.hashKey, config.hashIv)) {
    throw new EcpayError('ECPAY_SIGNATURE_INVALID', 'ECPay 查詢回應簽章驗證失敗', 502);
  }
  if (result.MerchantID !== config.merchantId || result.MerchantTradeNo !== merchantTradeNo) {
    throw new EcpayError('ECPAY_RESPONSE_MISMATCH', 'ECPay 回傳的商店或交易編號不符', 502);
  }

  return result;
}

function isLocallyVerifiablePayment(paymentType) {
  return paymentType === 'TWQR_OPAY'
    || paymentType === 'Flexible_Installment'
    || (typeof paymentType === 'string' && paymentType.startsWith('Credit_'));
}

module.exports = {
  EcpayError,
  createPaymentForm,
  isLocallyVerifiablePayment,
  makeMerchantTradeNo,
  queryTrade
};
