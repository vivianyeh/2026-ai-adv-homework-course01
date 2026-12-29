const crypto = require('crypto');
const {
  createPaymentForm,
  isLocallyVerifiablePayment,
  makeMerchantTradeNo,
  queryTrade
} = require('../src/services/ecpayAio');

const TEST_CONFIG = {
  ECPAY_MERCHANT_ID: '3002607',
  ECPAY_HASH_KEY: 'test-hash-key',
  ECPAY_HASH_IV: 'test-hash-iv',
  ECPAY_ENV: 'staging',
  BASE_URL: 'https://shop.example.test'
};

function setTestConfig(overrides = {}) {
  Object.assign(process.env, TEST_CONFIG, overrides);
}

function makeCheckMacValue(params) {
  const encoded = value => encodeURIComponent(value)
    .replace(/%20/g, '+')
    .replace(/~/g, '%7e')
    .replace(/'/g, '%27')
    .toLowerCase()
    .replace(/%2d/g, '-')
    .replace(/%5f/g, '_')
    .replace(/%2e/g, '.')
    .replace(/%21/g, '!')
    .replace(/%2a/g, '*')
    .replace(/%28/g, '(')
    .replace(/%29/g, ')');
  const values = Object.keys(params)
    .filter(key => key.toLowerCase() !== 'checkmacvalue')
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase(), 'en'))
    .map(key => `${key}=${params[key]}`)
    .join('&');
  const source = `HashKey=${TEST_CONFIG.ECPAY_HASH_KEY}&${values}&HashIV=${TEST_CONFIG.ECPAY_HASH_IV}`;
  return crypto.createHash('sha256').update(encoded(source), 'utf8').digest('hex').toUpperCase();
}

function signedResponse(params) {
  return new URLSearchParams({
    ...params,
    CheckMacValue: makeCheckMacValue(params)
  }).toString();
}

describe('ECPay AIO service', () => {
  let originalEnv;
  let originalFetch;

  beforeEach(() => {
    originalEnv = { ...process.env };
    originalFetch = global.fetch;
    setTestConfig();
  });

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
    global.fetch = originalFetch;
  });

  it('creates a signed staging credit card payment form', () => {
    const result = createPaymentForm(
      { id: 'order-1234', total_amount: 1250 },
      [{ product_name: 'Rose Bouquet', quantity: 2 }]
    );

    expect(result.paymentUrl).toBe('https://payment-stage.ecpay.com.tw/Cashier/AioCheckOut/V5');
    expect(result.fields).toMatchObject({
      MerchantID: TEST_CONFIG.ECPAY_MERCHANT_ID,
      MerchantTradeNo: 'ORDER1234',
      PaymentType: 'aio',
      TotalAmount: '1250',
      ItemName: 'Rose Bouquet x2',
      ReturnURL: 'https://shop.example.test/ecpay/notify',
      ChoosePayment: 'Credit',
      EncryptType: '1',
      ClientBackURL: 'https://shop.example.test/orders/order-1234?payment=returned'
    });
    expect(result.fields.MerchantTradeDate).toMatch(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(result.fields.CheckMacValue).toBe(makeCheckMacValue(result.fields));
  });

  it('rejects incomplete configuration and invalid order data', () => {
    delete process.env.ECPAY_HASH_KEY;
    expect(() => createPaymentForm(
      { id: 'order-1234', total_amount: 1250 },
      [{ product_name: 'Rose Bouquet', quantity: 1 }]
    )).toThrow(expect.objectContaining({ code: 'ECPAY_NOT_CONFIGURED' }));

    setTestConfig();
    expect(() => createPaymentForm(
      { id: 'order-1234', total_amount: 0 },
      [{ product_name: 'Rose Bouquet', quantity: 1 }]
    )).toThrow(expect.objectContaining({ code: 'INVALID_ORDER' }));
    expect(() => makeMerchantTradeNo('invalid/order')).toThrow(
      expect.objectContaining({ code: 'INVALID_ORDER_NUMBER' })
    );
  });

  it('accepts only locally query-verifiable payment types', () => {
    expect(isLocallyVerifiablePayment('Credit')).toBe(false);
    expect(isLocallyVerifiablePayment('Credit_CreditCard')).toBe(true);
    expect(isLocallyVerifiablePayment('TWQR_OPAY')).toBe(true);
    expect(isLocallyVerifiablePayment('ATM_TAISHIN')).toBe(false);
  });

  it('sends a signed QueryTradeInfo request and accepts a matching signed response', async () => {
    const tradeNo = 'ORDER1234';
    const responseParams = {
      MerchantID: TEST_CONFIG.ECPAY_MERCHANT_ID,
      MerchantTradeNo: tradeNo,
      TradeAmt: '1250',
      TradeStatus: '1',
      PaymentType: 'Credit_CreditCard',
      RtnCode: '1',
      RtnMsg: 'Succeeded'
    };
    global.fetch = vi.fn(async (_url, options) => {
      const requestParams = Object.fromEntries(new URLSearchParams(options.body));
      expect(requestParams.MerchantID).toBe(TEST_CONFIG.ECPAY_MERCHANT_ID);
      expect(requestParams.MerchantTradeNo).toBe(tradeNo);
      expect(requestParams.CheckMacValue).toBe(makeCheckMacValue(requestParams));
      return {
        ok: true,
        status: 200,
        text: async () => signedResponse(responseParams)
      };
    });

    await expect(queryTrade(tradeNo)).resolves.toMatchObject(responseParams);
    expect(global.fetch).toHaveBeenCalledWith(
      'https://payment-stage.ecpay.com.tw/Cashier/QueryTradeInfo/V5',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('rejects an invalid response signature and maps ECPay rate limiting', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => signedResponse({
        MerchantID: TEST_CONFIG.ECPAY_MERCHANT_ID,
        MerchantTradeNo: 'ORDER1234',
        RtnCode: '1'
      }).replace(/CheckMacValue=[^&]+/, 'CheckMacValue=INVALID')
    }));
    await expect(queryTrade('ORDER1234')).rejects.toMatchObject({
      code: 'ECPAY_SIGNATURE_INVALID',
      statusCode: 502
    });

    global.fetch = vi.fn(async () => ({ ok: false, status: 403, text: async () => '' }));
    await expect(queryTrade('ORDER1234')).rejects.toMatchObject({
      code: 'ECPAY_RATE_LIMITED',
      statusCode: 429,
      retryAfterSeconds: 1800
    });
  });

  it('rejects a signed response for a different merchant or trade number', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => signedResponse({
        MerchantID: TEST_CONFIG.ECPAY_MERCHANT_ID,
        MerchantTradeNo: 'OTHER1234',
        RtnCode: '1'
      })
    }));

    await expect(queryTrade('ORDER1234')).rejects.toMatchObject({
      code: 'ECPAY_RESPONSE_MISMATCH',
      statusCode: 502
    });
  });
});
