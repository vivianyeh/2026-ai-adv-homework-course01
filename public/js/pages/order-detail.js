const { createApp, ref, computed, onMounted, onUnmounted } = Vue;

createApp({
  setup() {
    if (!Auth.requireAuth()) return {};

    const el = document.getElementById('app');
    const orderId = el.dataset.orderId;
    const paymentResult = el.dataset.paymentResult || '';
    const order = ref(null);
    const loading = ref(true);
    const paying = ref(false);
    const checkingPayment = ref(false);
    const currentTime = ref(Date.now());
    const paymentNotice = ref(null);

    const statusMap = {
      pending: { label: '待付款', cls: 'bg-apricot/20 text-apricot' },
      paid: { label: '已付款', cls: 'bg-sage/20 text-sage' },
      failed: { label: '付款失敗', cls: 'bg-red-100 text-red-600' },
    };

    const paymentTypeNames = {
      Credit_CreditCard: '信用卡',
      Flexible_Installment: '信用卡分期',
      TWQR_OPAY: 'TWQR',
    };

    const locallyVerifiableTypes = Object.keys(paymentTypeNames);
    const hasUnsupportedPaymentType = computed(function () {
      return Boolean(order.value?.payment_type)
        && !locallyVerifiableTypes.includes(order.value.payment_type)
        && !order.value.payment_type.startsWith('Credit_');
    });

    const nextPaymentCheckAt = computed(function () {
      if (!order.value) return null;
      if (order.value.payment_next_check_at) {
        return new Date(order.value.payment_next_check_at).getTime();
      }
      if (order.value.payment_started_at) {
        return new Date(order.value.payment_started_at).getTime() + 10 * 60 * 1000;
      }
      return null;
    });

    const paymentCheckWaitSeconds = computed(function () {
      if (!nextPaymentCheckAt.value) return 0;
      return Math.max(0, Math.ceil((nextPaymentCheckAt.value - currentTime.value) / 1000));
    });

    const canCheckPayment = computed(function () {
      return order.value?.status === 'pending'
        && Boolean(order.value.payment_started_at)
        && Boolean(order.value.payment_returned_at)
        && !hasUnsupportedPaymentType.value
        && paymentCheckWaitSeconds.value === 0
        && !checkingPayment.value;
    });

    const paymentCheckLabel = computed(function () {
      if (checkingPayment.value) return '正在向 ECPay 查詢...';
      if (!order.value?.payment_returned_at) return '請先從 ECPay 返回商店';
      if (paymentCheckWaitSeconds.value > 0) {
        const minutes = Math.floor(paymentCheckWaitSeconds.value / 60);
        const seconds = paymentCheckWaitSeconds.value % 60;
        return `請等待 ${minutes} 分 ${String(seconds).padStart(2, '0')} 秒`;
      }
      return '查詢 ECPay 付款狀態';
    });

    function submitPaymentForm(paymentUrl, fields) {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = paymentUrl;

      Object.entries(fields).forEach(function ([name, value]) {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = name;
        input.value = value;
        form.appendChild(input);
      });

      document.body.appendChild(form);
      form.submit();
    }

    async function startPayment() {
      if (!order.value || paying.value || order.value.payment_started_at) return;
      paying.value = true;
      try {
        const result = await apiFetch('/api/orders/' + order.value.id + '/payment', {
          method: 'POST'
        });
        order.value.payment_started_at = result.data.paymentStartedAt;
        order.value.payment_next_check_at = result.data.nextCheckAt;
        submitPaymentForm(result.data.paymentUrl, result.data.fields);
      } catch (error) {
        Notification.show(error?.data?.message || '無法建立 ECPay 付款', 'error');
      } finally {
        paying.value = false;
      }
    }

    async function verifyPayment() {
      if (!canCheckPayment.value) return;
      checkingPayment.value = true;
      try {
        const result = await apiFetch('/api/orders/' + order.value.id + '/verify-payment', {
          method: 'POST'
        });
        order.value = result.data;
        paymentNotice.value = {
          text: result.message,
          cls: result.data.status === 'paid'
            ? 'bg-sage/10 text-sage border border-sage/20'
            : 'bg-apricot/10 text-apricot border border-apricot/20'
        };
      } catch (error) {
        const retryAfterSeconds = error?.data?.retryAfterSeconds;
        if (retryAfterSeconds && order.value) {
          order.value.payment_next_check_at = new Date(
            Date.now() + retryAfterSeconds * 1000
          ).toISOString();
        }
        paymentNotice.value = {
          text: error?.data?.message || '付款狀態查詢失敗，請稍後再試',
          cls: 'bg-red-50 text-red-600 border border-red-100'
        };
      } finally {
        checkingPayment.value = false;
      }
    }

    let clockInterval;
    onMounted(async function () {
      clockInterval = setInterval(function () {
        currentTime.value = Date.now();
      }, 1000);

      if (paymentResult === 'returned') {
        paymentNotice.value = {
          text: '已返回商店。綠界返回頁不會提供付款結果，請等待 10 分鐘後查詢訂單狀態。',
          cls: 'bg-apricot/10 text-apricot border border-apricot/20'
        };
      }

      try {
        const result = await apiFetch('/api/orders/' + orderId);
        order.value = result.data;
        if (paymentResult === 'returned' && order.value.payment_started_at) {
          const returned = await apiFetch('/api/orders/' + orderId + '/payment-returned', {
            method: 'POST'
          });
          order.value = returned.data;
          paymentNotice.value = {
            text: '已返回商店。此返回不代表付款成功，請等待 10 分鐘後查詢 ECPay 付款狀態。',
            cls: 'bg-apricot/10 text-apricot border border-apricot/20'
          };
          window.history.replaceState({}, '', window.location.pathname);
        } else if (paymentResult === 'returned') {
          paymentNotice.value = {
            text: '此訂單沒有已建立的 ECPay 付款流程，無法記錄返回時間。',
            cls: 'bg-red-50 text-red-600 border border-red-100'
          };
        }
      } catch (error) {
        paymentNotice.value = {
          text: error?.data?.message || '載入訂單或記錄返回狀態失敗',
          cls: 'bg-red-50 text-red-600 border border-red-100'
        };
      } finally {
        loading.value = false;
      }
    });

    onUnmounted(function () {
      if (clockInterval) clearInterval(clockInterval);
    });

    return {
      order,
      loading,
      paying,
      checkingPayment,
      paymentNotice,
      statusMap,
      paymentTypeNames,
      hasUnsupportedPaymentType,
      paymentCheckWaitSeconds,
      paymentCheckLabel,
      canCheckPayment,
      startPayment,
      verifyPayment
    };
  }
}).mount('#app');
