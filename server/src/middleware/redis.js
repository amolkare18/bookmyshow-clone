import { createClient } from '@redis/client'
import { RedisStore } from 'rate-limit-redis'

export async function connectRedis(url) {
  // Fail quickly on a bad startup configuration. Once connected, retry outages.
  let connected = false
  try {
    const client = createClient({
      url,
      socket: { connectTimeout: 3000, reconnectStrategy: () => connected ? 1000 : false },
      disableOfflineQueue: true,
      commandOptions: { timeout: 2000, rejectInFlight: true },
    })
    let outage = false
    client.on('error', () => {
      if (!outage) console.error('Redis connection unavailable.')
      outage = true
    })
    client.on('ready', () => {
      if (outage) console.log('Redis connection restored.')
      outage = false
    })
    await client.connect()
    connected = true
    return client
  } catch {
    throw new Error('Cannot connect to Redis. Check REDIS_URL and start Redis before the API.')
  }
}

export class RateStoreError extends Error {}

// A failed counter check must stop the request, even on a second API server.
class SharedCounter extends RedisStore {
  async increment(key) {
    try {
      return await super.increment(key)
    } catch (cause) {
      throw new RateStoreError('Rate limit check unavailable', { cause })
    }
  }
}

export function redisPolicies(client, prefix = 'bookmyshow:limits:') {
  const sendCommand = (...args) => client.sendCommand(args)
  return {
    api: { store: new SharedCounter({ sendCommand, prefix: prefix + 'ip:' }) },
    bookingWrites: { store: new SharedCounter({ sendCommand, prefix: prefix + 'user:' }) },
  }
}
