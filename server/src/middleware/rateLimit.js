import { rateLimit } from 'express-rate-limit'

export const RATE_LIMITS = {
  api: { windowMs: 60_000, limit: 120 },
  bookingWrites: { windowMs: 60_000, limit: 20 },
}

function limiter(policy, identifier, property, message, extra = {}) {
  return rateLimit({
    ...policy,
    identifier,
    requestPropertyName: property,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler(req, res) {
      const seconds = Math.max(1, Math.ceil((req[property].resetTime.getTime() - Date.now()) / 1000))
      res.set({ 'Cache-Control': 'no-store', 'Retry-After': String(seconds) })
      res.status(429).json({
        error: message + ' Try again in ' + seconds + ' seconds.',
        retryAfterSeconds: seconds,
      })
    },
    ...extra,
  })
}

// Each Express app gets separate counters. Small test policies exercise the
// same middleware without sending hundreds of requests or waiting a minute.
export function createRateLimiters(policies = {}) {
  return {
    api: limiter(
      { ...RATE_LIMITS.api, ...policies.api },
      'api', 'apiRateLimit', 'Too many API requests.',
    ),
    bookingWrites: limiter(
      { ...RATE_LIMITS.bookingWrites, ...policies.bookingWrites },
      'booking-writes', 'bookingRateLimit', 'Too many booking changes.',
      {
        // This middleware runs only after requireUser verifies the identity.
        keyGenerator: req => req.user.id,
        skip: req => !['POST', 'DELETE'].includes(req.method),
      },
    ),
  }
}
