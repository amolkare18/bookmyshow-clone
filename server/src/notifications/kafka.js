import { Admin, Consumer, Producer, stringDeserializers, stringSerializers } from '@platformatic/kafka'

export const bookingTopic = process.env.KAFKA_TOPIC || 'bookmyshow.booking-confirmed.v1'
export const broker = {
  bootstrapBrokers: [process.env.KAFKA_BROKER || '127.0.0.1:9092'],
  retries: 2, timeout: 5000,
}

export async function ensureTopic(topic) {
  const admin = new Admin({ ...broker, clientId: 'bookmyshow-setup' })
  try {
    if (!(await admin.listTopics()).includes(topic)) {
      await admin.createTopics({ topics: [topic], partitions: 1, replicas: 1 })
    }
  } finally {
    await admin.close()
  }
}

export function createProducer() {
  return new Producer({ ...broker, clientId: 'booking-outbox', serializers: stringSerializers })
}

export function createConsumer(topic) {
  return new Consumer({
    ...broker, clientId: 'mock-notifications', groupId: topic + '-notifications',
    // Keep a local broker restart from waiting a full minute for the old member.
    sessionTimeout: 10000, rebalanceTimeout: 20000, heartbeatInterval: 3000,
    deserializers: stringDeserializers,
  })
}

export function subscribe(consumer, topic) {
  // Resume the group's progress. A brand-new group reads any waiting messages.
  return consumer.consume({
    topics: [topic], mode: 'committed', fallbackMode: 'earliest', autocommit: false,
  })
}
