const { app, request, registerUser } = require('./setup');
const crypto = require('crypto');
const db = require('../src/database');
const { makeMerchantTradeNo } = require('../src/services/ecpayAio');

function makeCheckMacValue(params) {
  const keys = Object.keys(params)
    .filter(key => key.toLowerCase() !== 'checkmacvalue')
    .sort((left, right) => {
      const a = left.toLowerCase();
      const b = right.toLowerCase();
      return a < b ? -1 : a > b ? 1 : 0;
    });
  const values = keys.map(key => `${key}=${params[key]}`).join('&');
  const source = `HashKey=${process.env.ECPAY_HASH_KEY}&${values}&HashIV=${process.env.ECPAY_HASH_IV}`;
  const encoded = encodeURIComponent(source)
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
  return crypto.createHash('sha256').update(encoded, 'utf8').digest('hex').toUpperCase();
}

describe('Orders API', () => {
  let userToken;
  let productId;
  let orderId;

  beforeAll(async () => {
    // Register a user for order tests
    const { token } = await registerUser();
    userToken = token;

    // Get a product id
    const prodRes = await request(app).get('/api/products');
    productId = prodRes.body.data.products[0].id;

    // Add product to cart
    await request(app)
      .post('/api/cart')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ productId, quantity: 1 });
  });

  it('should create an order from cart', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        recipientName: '測試收件人',
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
      });

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('error', null);
    expect(res.body).toHaveProperty('message');
    expect(res.body.data).toHaveProperty('id');
    expect(res.body.data).toHaveProperty('order_no');
    expect(res.body.data).toHaveProperty('total_amount');
    expect(res.body.data).toHaveProperty('status', 'pending');
    expect(res.body.data).toHaveProperty('items');
    expect(Array.isArray(res.body.data.items)).toBe(true);

    orderId = res.body.data.id;
  });

  it('should verify a paid order even when the browser did not return from ECPay', async () => {
    const configKeys = [
      'ECPAY_MERCHANT_ID',
      'ECPAY_HASH_KEY',
      'ECPAY_HASH_IV',
      'ECPAY_ENV',
      'ECPAY_RETURN_URL',
      'BASE_URL'
    ];
    const previousConfig = Object.fromEntries(configKeys.map(key => [key, process.env[key]]));
    const previousFetch = global.fetch;
    Object.assign(process.env, {
      ECPAY_MERCHANT_ID: '3002607',
      ECPAY_HASH_KEY: 'pwFHCqoQZGmho4w6',
      ECPAY_HASH_IV: 'EkRm7iFT261dpevs',
      ECPAY_ENV: 'staging',
      ECPAY_RETURN_URL: 'https://shop.example.test/ecpay/notify',
      BASE_URL: 'https://shop.example.test'
    });

    try {
      const paymentRes = await request(app)
        .post(`/api/orders/${orderId}/payment`)
        .set('Authorization', `Bearer ${userToken}`);
      expect(paymentRes.status).toBe(200);

      db.prepare(
        'UPDATE orders SET payment_next_check_at = ? WHERE id = ?'
      ).run(new Date(Date.now() - 1000).toISOString(), orderId);

      global.fetch = vi.fn(async () => {
        const responseParams = {
          MerchantID: process.env.ECPAY_MERCHANT_ID,
          MerchantTradeNo: makeMerchantTradeNo(orderId),
          TradeAmt: String(paymentRes.body.data.fields.TotalAmount),
          TradeStatus: '1',
          PaymentType: 'Credit_CreditCard',
          RtnCode: '1',
          RtnMsg: 'Succeeded'
        };
        return {
          ok: true,
          status: 200,
          text: async () => new URLSearchParams({
            ...responseParams,
            CheckMacValue: makeCheckMacValue(responseParams)
          }).toString()
        };
      });

      const verifyRes = await request(app)
        .post(`/api/orders/${orderId}/verify-payment`)
        .set('Authorization', `Bearer ${userToken}`);

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.data).toMatchObject({
        id: orderId,
        status: 'paid',
        payment_type: 'Credit_CreditCard',
        payment_returned_at: null
      });
      expect(verifyRes.body.message).toBe('付款成功，已由 ECPay 查詢結果確認');
    } finally {
      global.fetch = previousFetch;
      for (const key of configKeys) {
        if (previousConfig[key] === undefined) delete process.env[key];
        else process.env[key] = previousConfig[key];
      }
    }
  });

  it('should fail to create order with empty cart', async () => {
    // The cart was already cleared by the previous order
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        recipientName: '測試收件人',
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
      });

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error');
  });

  it('should fail to create order without auth', async () => {
    const res = await request(app)
      .post('/api/orders')
      .send({
        recipientName: '測試收件人',
        recipientEmail: 'recipient@example.com',
        recipientAddress: '台北市測試路 123 號',
      });

    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).not.toBeNull();
  });

  it('should get order list', async () => {
    const res = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('error', null);
    expect(res.body.data).toHaveProperty('orders');
    expect(Array.isArray(res.body.data.orders)).toBe(true);
    expect(res.body.data.orders.length).toBeGreaterThan(0);
  });

  it('should get order detail', async () => {
    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('error', null);
    expect(res.body.data).toHaveProperty('id', orderId);
    expect(res.body.data).toHaveProperty('order_no');
    expect(res.body.data).toHaveProperty('items');
    expect(Array.isArray(res.body.data.items)).toBe(true);
  });

  it('should return 404 for non-existent order', async () => {
    const res = await request(app)
      .get('/api/orders/non-existent-order-id')
      .set('Authorization', `Bearer ${userToken}`);

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('data', null);
    expect(res.body).toHaveProperty('error');
  });
});
