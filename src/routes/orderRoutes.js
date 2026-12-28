const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const authMiddleware = require('../middleware/authMiddleware');
const {
  EcpayError,
  createPaymentForm,
  isLocallyVerifiablePayment,
  makeMerchantTradeNo,
  queryTrade
} = require('../services/ecpayAio');

const router = express.Router();
const PAYMENT_CHECK_DELAY_MS = 10 * 60 * 1000;
const PAYMENT_CHECK_COOLDOWN_MS = 10 * 60 * 1000;

router.use(authMiddleware);

function generateOrderNo() {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const random = uuidv4().slice(0, 5).toUpperCase();
  return `ORD-${dateStr}-${random}`;
}

/**
 * @openapi
 * /api/orders:
 *   post:
 *     summary: 從購物車建立訂單
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [recipientName, recipientEmail, recipientAddress]
 *             properties:
 *               recipientName:
 *                 type: string
 *               recipientEmail:
 *                 type: string
 *                 format: email
 *               recipientAddress:
 *                 type: string
 *     responses:
 *       201:
 *         description: 訂單建立成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     order_no:
 *                       type: string
 *                     total_amount:
 *                       type: integer
 *                     status:
 *                       type: string
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           product_name:
 *                             type: string
 *                           product_price:
 *                             type: integer
 *                           quantity:
 *                             type: integer
 *                     created_at:
 *                       type: string
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       400:
 *         description: 購物車為空或庫存不足或收件資訊缺失
 */
router.post('/', (req, res) => {
  const { recipientName, recipientEmail, recipientAddress } = req.body;
  const userId = req.user.userId;

  if (!recipientName || !recipientEmail || !recipientAddress) {
    return res.status(400).json({
      data: null,
      error: 'VALIDATION_ERROR',
      message: '收件人姓名、Email 和地址為必填欄位'
    });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(recipientEmail)) {
    return res.status(400).json({
      data: null,
      error: 'VALIDATION_ERROR',
      message: 'Email 格式不正確'
    });
  }

  // Get cart items with product info
  const cartItems = db.prepare(
    `SELECT ci.id, ci.product_id, ci.quantity,
            p.name as product_name, p.price as product_price, p.stock as product_stock
     FROM cart_items ci
     JOIN products p ON ci.product_id = p.id
     WHERE ci.user_id = ?`
  ).all(userId);

  if (cartItems.length === 0) {
    return res.status(400).json({
      data: null,
      error: 'CART_EMPTY',
      message: '購物車為空'
    });
  }

  // Check stock
  const insufficientItems = cartItems.filter(item => item.quantity > item.product_stock);
  if (insufficientItems.length > 0) {
    const names = insufficientItems.map(i => i.product_name).join(', ');
    return res.status(400).json({
      data: null,
      error: 'STOCK_INSUFFICIENT',
      message: `以下商品庫存不足：${names}`
    });
  }

  // Calculate total
  const totalAmount = cartItems.reduce(
    (sum, item) => sum + item.product_price * item.quantity, 0
  );

  const orderId = uuidv4();
  const orderNo = generateOrderNo();

  // Transaction: create order, order items, deduct stock, clear cart
  const createOrder = db.transaction(() => {
    db.prepare(
      `INSERT INTO orders (id, order_no, user_id, recipient_name, recipient_email, recipient_address, total_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(orderId, orderNo, userId, recipientName, recipientEmail, recipientAddress, totalAmount);

    const insertItem = db.prepare(
      `INSERT INTO order_items (id, order_id, product_id, product_name, product_price, quantity)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const updateStock = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');

    for (const item of cartItems) {
      insertItem.run(uuidv4(), orderId, item.product_id, item.product_name, item.product_price, item.quantity);
      updateStock.run(item.quantity, item.product_id);
    }

    db.prepare('DELETE FROM cart_items WHERE user_id = ?').run(userId);
  });

  createOrder();

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const orderItems = db.prepare(
    'SELECT product_name, product_price, quantity FROM order_items WHERE order_id = ?'
  ).all(orderId);

  res.status(201).json({
    data: {
      id: order.id,
      order_no: order.order_no,
      total_amount: order.total_amount,
      status: order.status,
      items: orderItems,
      created_at: order.created_at
    },
    error: null,
    message: '訂單建立成功'
  });
});

/**
 * @openapi
 * /api/orders:
 *   get:
 *     summary: 自己的訂單列表
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: 成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     orders:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           order_no:
 *                             type: string
 *                           total_amount:
 *                             type: integer
 *                           status:
 *                             type: string
 *                           created_at:
 *                             type: string
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 */
router.get('/', (req, res) => {
  const orders = db.prepare(
    'SELECT id, order_no, total_amount, status, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC'
  ).all(req.user.userId);

  res.json({
    data: { orders },
    error: null,
    message: '成功'
  });
});

/**
 * @openapi
 * /api/orders/{id}:
 *   get:
 *     summary: 訂單詳情
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 成功
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     order_no:
 *                       type: string
 *                     recipient_name:
 *                       type: string
 *                     recipient_email:
 *                       type: string
 *                     recipient_address:
 *                       type: string
 *                     total_amount:
 *                       type: integer
 *                     status:
 *                       type: string
 *                     created_at:
 *                       type: string
 *                     items:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: string
 *                           product_id:
 *                             type: string
 *                           product_name:
 *                             type: string
 *                           product_price:
 *                             type: integer
 *                           quantity:
 *                             type: integer
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       404:
 *         description: 訂單不存在
 */
router.get('/:id', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(req.params.id, req.user.userId);

  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);

  res.json({
    data: { ...order, items },
    error: null,
    message: '成功'
  });
});

/**
 * @openapi
 * /api/orders/{id}/payment:
 *   post:
 *     summary: 建立 ECPay AIO 付款表單
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 回傳付款表單目的網址與欄位；瀏覽器須將欄位以 POST 送至 ECPay
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 data:
 *                   type: object
 *                   properties:
 *                     paymentUrl:
 *                       type: string
 *                     fields:
 *                       type: object
 *                     paymentStartedAt:
 *                       type: string
 *                     nextCheckAt:
 *                       type: string
 *                 error:
 *                   type: string
 *                   nullable: true
 *                 message:
 *                   type: string
 *       400:
 *         description: 訂單狀態不允許付款
 *       503:
 *         description: ECPay 設定不完整或無效
 *       404:
 *         description: 訂單不存在
 */
router.post('/:id/payment', (req, res) => {
  const order = db.prepare(
    'SELECT * FROM orders WHERE id = ? AND user_id = ?'
  ).get(req.params.id, req.user.userId);
  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }
  if (order.status !== 'pending') {
    return res.status(400).json({
      data: null,
      error: 'INVALID_STATUS',
      message: '只有待付款訂單可以建立付款'
    });
  }

  if (order.payment_started_at) {
    return res.status(409).json({
      data: null,
      error: 'PAYMENT_ALREADY_STARTED',
      message: '此訂單已送出付款，請返回訂單頁查詢付款狀態'
    });
  }

  try {
    const items = db.prepare(
      'SELECT product_name, quantity FROM order_items WHERE order_id = ?'
    ).all(order.id);
    const paymentForm = createPaymentForm(order, items);
    const paymentStartedAt = new Date().toISOString();
    const nextCheckAt = new Date(Date.now() + PAYMENT_CHECK_DELAY_MS).toISOString();
    const update = db.prepare(
      `UPDATE orders
       SET payment_started_at = ?, payment_next_check_at = ?
       WHERE id = ? AND user_id = ? AND status = 'pending' AND payment_started_at IS NULL`
    ).run(paymentStartedAt, nextCheckAt, order.id, req.user.userId);

    if (update.changes !== 1) {
      return res.status(409).json({
        data: null,
        error: 'PAYMENT_ALREADY_STARTED',
        message: '此訂單已送出付款，請返回訂單頁查詢付款狀態'
      });
    }

    res.json({
      data: {
        ...paymentForm,
        paymentStartedAt,
        nextCheckAt
      },
      error: null,
      message: '付款資料已建立'
    });
  } catch (error) {
    if (error instanceof EcpayError) {
      return res.status(error.statusCode).json({
        data: null,
        error: error.code,
        message: error.message
      });
    }
    throw error;
  }
});

/**
 * @openapi
 * /api/orders/{id}/payment-returned:
 *   post:
 *     summary: 記錄消費者由 ECPay 返回訂單頁
 *     description: 僅設定第一次可查詢時間，不接收或判斷付款結果。
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 記錄返回時間並回傳訂單
 *       400:
 *         description: 尚未建立付款流程
 *       404:
 *         description: 訂單不存在
 */
router.post('/:id/payment-returned', (req, res) => {
  const order = db.prepare(
    'SELECT * FROM orders WHERE id = ? AND user_id = ?'
  ).get(req.params.id, req.user.userId);
  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }
  if (!order.payment_started_at) {
    return res.status(400).json({
      data: null,
      error: 'PAYMENT_NOT_STARTED',
      message: '尚未建立 ECPay 付款流程'
    });
  }

  if (order.status === 'pending' && !order.payment_returned_at) {
    const now = Date.now();
    const paymentStartCheckAt = order.payment_next_check_at
      ? new Date(order.payment_next_check_at).getTime()
      : new Date(order.payment_started_at).getTime() + PAYMENT_CHECK_DELAY_MS;
    const nextCheckAt = new Date(Math.max(
      now + PAYMENT_CHECK_DELAY_MS,
      Number.isFinite(paymentStartCheckAt) ? paymentStartCheckAt : 0
    )).toISOString();
    db.prepare(
      `UPDATE orders
       SET payment_returned_at = ?, payment_next_check_at = ?
       WHERE id = ? AND user_id = ? AND status = 'pending' AND payment_returned_at IS NULL`
    ).run(new Date(now).toISOString(), nextCheckAt, order.id, req.user.userId);
  }

  const updated = db.prepare(
    'SELECT * FROM orders WHERE id = ? AND user_id = ?'
  ).get(order.id, req.user.userId);
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  res.json({
    data: { ...updated, items },
    error: null,
    message: '已記錄返回時間；付款狀態仍須等待本機向 ECPay 查詢'
  });
});

/**
 * @openapi
 * /api/orders/{id}/verify-payment:
 *   post:
 *     summary: 透過 ECPay QueryTradeInfo 驗證訂單付款狀態
 *     tags: [Orders]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: 回傳查詢後的訂單狀態
 *       404:
 *         description: 訂單不存在
 *       429:
 *         description: 尚未到下次可查詢時間，或 ECPay 限制查詢頻率
 *       502:
 *         description: ECPay 查詢失敗或回應無法驗證
 */
router.post('/:id/verify-payment', async (req, res) => {
  const order = db.prepare(
    'SELECT * FROM orders WHERE id = ? AND user_id = ?'
  ).get(req.params.id, req.user.userId);
  if (!order) {
    return res.status(404).json({ data: null, error: 'NOT_FOUND', message: '訂單不存在' });
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  const orderWithItems = { ...order, items };
  if (order.status !== 'pending') {
    return res.json({
      data: orderWithItems,
      error: null,
      message: order.status === 'paid' ? '此訂單已確認付款' : '此訂單付款未成立'
    });
  }
  if (!order.payment_started_at) {
    return res.status(400).json({
      data: null,
      error: 'PAYMENT_NOT_STARTED',
      message: '請先前往 ECPay 完成付款流程'
    });
  }
  if (!order.payment_returned_at) {
    return res.status(400).json({
      data: null,
      error: 'PAYMENT_RETURN_NOT_RECORDED',
      message: '請先從 ECPay 返回商店，再等待 10 分鐘查詢'
    });
  }
  if (order.payment_type && !isLocallyVerifiablePayment(order.payment_type)) {
    return res.json({
      data: orderWithItems,
      error: null,
      message: '此付款方式無法透過本機查詢確認，訂單維持待付款；請至 ECPay 商家後台確認'
    });
  }

  const now = Date.now();
  const nextCheckAt = order.payment_next_check_at
    ? new Date(order.payment_next_check_at).getTime()
    : new Date(order.payment_started_at).getTime() + PAYMENT_CHECK_DELAY_MS;
  if (Number.isFinite(nextCheckAt) && now < nextCheckAt) {
    const retryAfterSeconds = Math.ceil((nextCheckAt - now) / 1000);
    res.set('Retry-After', String(retryAfterSeconds));
    return res.status(429).json({
      data: null,
      error: 'PAYMENT_CHECK_TOO_SOON',
      message: `請等待 ${Math.ceil(retryAfterSeconds / 60)} 分鐘後再查詢`,
      retryAfterSeconds
    });
  }

  const merchantTradeNo = makeMerchantTradeNo(order.id);
  const nextAllowedAt = new Date(now + PAYMENT_CHECK_COOLDOWN_MS).toISOString();
  db.prepare(
    `UPDATE orders SET payment_next_check_at = ?
     WHERE id = ? AND user_id = ? AND status = 'pending'`
  ).run(nextAllowedAt, order.id, req.user.userId);

  let trade;
  try {
    trade = await queryTrade(merchantTradeNo);
  } catch (error) {
    if (error instanceof EcpayError) {
      if (error.retryAfterSeconds) {
        const providerCooldownAt = new Date(Date.now() + error.retryAfterSeconds).toISOString();
        db.prepare(
          `UPDATE orders SET payment_next_check_at = ?
           WHERE id = ? AND user_id = ? AND status = 'pending'`
        ).run(providerCooldownAt, order.id, req.user.userId);
        res.set('Retry-After', String(error.retryAfterSeconds));
      }
      return res.status(error.statusCode).json({
        data: null,
        error: error.code,
        message: error.message,
        ...(error.retryAfterSeconds ? { retryAfterSeconds: error.retryAfterSeconds } : {})
      });
    }
    return res.status(502).json({
      data: null,
      error: 'ECPAY_QUERY_FAILED',
      message: 'ECPay 查詢失敗，請稍後再試'
    });
  }

  const tradeStatus = String(trade.TradeStatus || '');
  const paymentType = trade.PaymentType || null;
  const paymentTypeSupported = isLocallyVerifiablePayment(paymentType);
  const returnedAmount = trade.TradeAmt === undefined ? null : Number(trade.TradeAmt);
  if (returnedAmount !== null && returnedAmount !== order.total_amount) {
    return res.status(502).json({
      data: null,
      error: 'ECPAY_AMOUNT_MISMATCH',
      message: 'ECPay 回傳金額與訂單金額不符，訂單狀態未變更'
    });
  }

  if (tradeStatus === '1' && returnedAmount !== order.total_amount) {
    return res.status(502).json({
      data: null,
      error: 'ECPAY_AMOUNT_MISMATCH',
      message: 'ECPay 未回傳可驗證的付款金額，訂單狀態未變更'
    });
  }

  if (tradeStatus === '1' && !paymentTypeSupported) {
    db.prepare(
      `UPDATE orders SET payment_type = ?
       WHERE id = ? AND user_id = ? AND status = 'pending'`
    ).run(paymentType, order.id, req.user.userId);
    const refreshed = db.prepare(
      'SELECT * FROM orders WHERE id = ? AND user_id = ?'
    ).get(order.id, req.user.userId);
    return res.json({
      data: { ...refreshed, items },
      error: null,
      message: '此付款方式無法透過本機查詢確認，訂單維持待付款；請至 ECPay 商家後台確認'
    });
  }

  let message = 'ECPay 尚未確認付款，請等待 10 分鐘後再次查詢';
  if (tradeStatus === '1') {
    db.prepare(
      `UPDATE orders
       SET status = 'paid', payment_type = ?, payment_next_check_at = NULL
       WHERE id = ? AND user_id = ? AND status = 'pending'`
    ).run(paymentType, order.id, req.user.userId);
    message = '付款成功，已由 ECPay 查詢結果確認';
  } else if (tradeStatus === '10200095') {
    db.prepare(
      `UPDATE orders
       SET status = 'failed', payment_type = ?, payment_next_check_at = NULL
       WHERE id = ? AND user_id = ? AND status = 'pending'`
    ).run(paymentType, order.id, req.user.userId);
    message = 'ECPay 回報交易未成立';
  } else {
    db.prepare(
      `UPDATE orders SET payment_type = ?
       WHERE id = ? AND user_id = ? AND status = 'pending'`
    ).run(paymentType, order.id, req.user.userId);
    if (paymentType && !paymentTypeSupported) {
      message = '此付款方式需仰賴 Server Notify；本機無法確認付款，訂單維持待付款';
    }
  }

  const updated = db.prepare(
    'SELECT * FROM orders WHERE id = ? AND user_id = ?'
  ).get(order.id, req.user.userId);
  res.json({
    data: { ...updated, items },
    error: null,
    message
  });
});

module.exports = router;
