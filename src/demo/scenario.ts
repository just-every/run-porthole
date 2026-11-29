export const company = 'Northstar Market'
export const checkout = 'checkout-svc'
export const environment = 'production'
export const team = 'Checkout'
export const metric = 'checkout.request.p95'
export const traceId = '8c92659944ec4377a96fddcf4296e1c5'
export const deploy = 'Checkout v412 deployed'
export const services = ['api-gateway', 'auth-svc', checkout, 'inventory-svc', 'orders-db', 'payments-svc', 'support-svc']

export const nanos = (time: number) => String(BigInt(time) * 1_000_000n)
export const source = 'd97e0347-4a6b-43e8-81b0-cb7fd468cc30'
export const countMonitor = 'a7bdb6ee-926f-41c2-b2a6-2e4258485be3'
export const hostMonitor = '756c8d1f-1762-4906-af61-106a54b0282e'
export const hosts = ['checkout-worker-1', 'checkout-worker-2']
export const checkoutScope = { services: [checkout], environments: [environment], teams: [team] }
