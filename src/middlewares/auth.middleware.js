const { verifyToken } = require('../helpers/token')
const Subscription = require('../models/subscription.model')
const { ROLES } = require('../utils')

module.exports = {
    // Only lets a logged-in admin through. Runs before multer on the upload
    // routes, so files from anyone else are never written to disk.
    AdminVerifier: async (req, res, next) => {
        try {
            const header = req.get('Authorization') || ''
            const token = header.split(' ')[1]

            if (!token) return res.status(401).send({ success: false, message: 'No token provided' })

            const decoded = await verifyToken(token)

            if (decoded?.role !== ROLES.ADMIN) {
                return res.status(403).send({ success: false, message: 'Admin access required' })
            }

            req.decoded = decoded
            next()
        }
        catch (e) {
            return res.status(401).send({ success: false, message: 'Invalid or expired token. Please log in again.' })
        }
    },
    AuthVerifier: async (req, res, next) => {
        try {

            var token = req.get('Authorization')

            if (!token) return res.status(401).send({ message: 'No token provided' })

            token = token.split(" ")[1]

            if (token) {

                var decoded = await verifyToken(token)

                if (decoded) {
                    req.decoded = decoded
                    next();
                }

            } else {
                throw new Error()
            }

        }
        catch (e) {
            console.log("Error Message :: ", e)
            return res.status(500).send({ message: 'Failed to authenticate token.' })
        }
    },
    ByPass: async (req, res, next) => {
        try {

            var token = req.get('Authorization')
            req.access_to = []

            if (token) {

                token = token.split(" ")[1]
                let decoded = await verifyToken(token)
                let subscription = await Subscription.findOne({ user: decoded.id, active: true }).populate("package")

                if (decoded) {
                    req.decoded = decoded
                }

                if (subscription) {
                    // Allow access if active AND (not canceled OR not yet expired)
                    const now = new Date()
                    const accessValid = subscription.active && (
                        !subscription.canceledAt || new Date(subscription.expiry) > now
                    )
                    if (accessValid) {
                        req.access_to = subscription.package.genre
                    }
                    // If expired after cancel, flip active off so future queries are clean
                    if (subscription.canceledAt && new Date(subscription.expiry) <= now && subscription.active) {
                        subscription.active = false
                        subscription.save().catch(() => {})
                    }
                }

            }

            next();

        }
        catch (e) {
            console.log("Error Message :: ", e)
            return res.status(500).send({ message: 'Failed to authenticate token.' })
        }
    }
};
