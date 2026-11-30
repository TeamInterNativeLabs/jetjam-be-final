const Subscription = require('../models/subscription.model')
const { getPayPalSubscription } = require('./paypal')

// Nightly job. Before switching off a subscription whose stored expiry has passed,
// ask PayPal about it. If PayPal still has it ACTIVE, the customer is still paying
// (a renewal webhook may have been missed or be running late), so keep access and
// move the expiry to PayPal's next billing date instead of cutting them off.
const expireSubscriptions = async (now = new Date()) => {
    const due = await Subscription.find({ active: true, expiry: { $lt: now } })
    const summary = { kept: 0, expired: 0, skipped: 0 }

    for (const sub of due) {
        const id = sub.method_subscription_id
        try {
            const pp = await getPayPalSubscription(id)

            if (pp.found && pp.status === 'ACTIVE') {
                const update = pp.nextBillingTime && pp.nextBillingTime > now ? { expiry: pp.nextBillingTime } : {}
                if (Object.keys(update).length) {
                    await Subscription.updateOne({ _id: sub._id }, { $set: update })
                }
                summary.kept++
                console.log(`[CRON] ${id} still active in PayPal; kept access${update.expiry ? `, expiry -> ${update.expiry.toISOString()}` : ''}`)
            } else {
                await Subscription.updateOne({ _id: sub._id }, { $set: { active: false } })
                summary.expired++
                console.log(`[CRON] ${id} expired (PayPal: ${pp.found ? pp.status : 'not found'})`)
            }
        } catch (e) {
            // PayPal unreachable: leave it alone and try again tomorrow,
            // rather than cutting off someone who may be paying.
            summary.skipped++
            console.log(`[CRON] Could not check ${id} with PayPal, will retry tomorrow:`, e.message)
        }
    }

    return summary
}

module.exports = { expireSubscriptions }
