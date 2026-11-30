const paypalClient = require('../configs/paypal');

async function getFetch() {
    return (await import('node-fetch')).default;
}

const getUserCurrentSubscription = async email => {

    const accessToken = await paypalClient.getAccessToken();

    const subscription = await fetch(`${process.env.PAYPAL_API_URL}/v1/billing/subscriptions?status=ACTIVE&email_address=${encodeURIComponent(email)}`, {
        method: 'GET',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        }
    });
    
    if (!subscription.ok) {
        throw new Error(`Failed to fetch subscriptions: ${subscription}`);
    }

    const subscriptions_data = await subscription.json();
    return subscriptions_data.subscriptions || [];

};

const cancelPayPalSubscription = async (subscriptionId, reason = 'Customer requested cancellation') => {
    const accessToken = await paypalClient.getAccessToken();
    const res = await fetch(`${process.env.PAYPAL_API_URL}/v1/billing/subscriptions/${subscriptionId}/cancel`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || `PayPal cancel failed: ${res.status}`);
    }
};

// Looks a subscription up in PayPal.
// Returns { found: false } if PayPal doesn't know it (e.g. a sandbox ID in the live DB),
// otherwise { found: true, status, nextBillingTime }. Throws if PayPal can't be reached,
// so callers can tell "not found" apart from "couldn't check".
const getPayPalSubscription = async (subscriptionId) => {
    const accessToken = await paypalClient.getAccessToken();
    const res = await fetch(`${process.env.PAYPAL_API_URL}/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        }
    });
    if (res.status === 404) return { found: false };
    if (!res.ok) throw new Error(`PayPal returned ${res.status} for subscription ${subscriptionId}`);
    const data = await res.json();
    const next = data.billing_info?.next_billing_time;
    const lastPaid = data.billing_info?.last_payment?.time;
    return {
        found: true,
        status: data.status,
        nextBillingTime: next ? new Date(next) : null,
        lastPaymentTime: lastPaid ? new Date(lastPaid) : null
    };
};

const addDays = (date, days) => {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
};

// The date a subscription is paid up to after a successful payment, taken from PayPal.
// Using PayPal's date (instead of adding 30 days to the stored expiry) means duplicate
// webhook deliveries and 31-day months can't make the date drift, and a fake webhook
// can't extend access beyond what PayPal says was paid.
// Returns null if PayPal doesn't know the subscription (caller should not extend it).
const nextExpiryAfterPayment = async (subscriptionId, paidAt) => {
    let pp;
    try {
        pp = await getPayPalSubscription(subscriptionId);
    } catch (e) {
        // PayPal unreachable: don't cut off a paying customer; give 30 days from the payment.
        console.log(`[PayPal] Could not fetch subscription ${subscriptionId}:`, e.message);
        return addDays(paidAt || new Date(), 30);
    }
    if (!pp.found) return null;
    if (pp.nextBillingTime) return pp.nextBillingTime;
    // Cancelled/suspended after a final payment: paid up to 30 days after that payment.
    if (pp.lastPaymentTime) return addDays(pp.lastPaymentTime, 30);
    return null;
};

module.exports = {
    getUserCurrentSubscription,
    cancelPayPalSubscription,
    getPayPalSubscription,
    nextExpiryAfterPayment
}
