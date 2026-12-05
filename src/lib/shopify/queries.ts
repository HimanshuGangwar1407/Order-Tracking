/**
 * GraphQL Admin API documents (version in config.ts). Field names are from the 2026-10 reference
 * (Order, LineItem, MailingAddress, Customer, FulfillmentOrder, fulfillmentCreate,
 * webhookSubscriptionCreate).
 */
const ORDER_FIELDS = /* GraphQL */ `
  id
  name
  createdAt
  updatedAt
  cancelledAt
  displayFinancialStatus
  displayFulfillmentStatus
  paymentGatewayNames
  currencyCode
  tags
  note
  email
  phone
  currentSubtotalPriceSet { shopMoney { amount } }
  currentTotalPriceSet { shopMoney { amount currencyCode } }
  totalOutstandingSet { shopMoney { amount } }
  currentTotalDiscountsSet { shopMoney { amount } }
  currentShippingPriceSet { shopMoney { amount } }
  currentTotalTaxSet { shopMoney { amount } }
  totalPriceSet { shopMoney { amount } }
  taxesIncluded
  test
  totalDiscountsSet { shopMoney { amount } }
  totalShippingPriceSet { shopMoney { amount } }
  fulfillments(first: 20) { createdAt trackingInfo(first: 10) { number company } }
  refunds(first: 50) {
    id
    createdAt
    note
    totalRefundedSet { shopMoney { amount } }
    refundLineItems(first: 100) { nodes { quantity subtotalSet { shopMoney { amount } } lineItem { id sku title } } }
  }
  customer { firstName lastName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
  shippingAddress { name firstName lastName phone address1 address2 city province zip countryCodeV2 }
  lineItems(first: 100) {
    nodes {
      id
      title
      variantTitle
      sku
      quantity
      requiresShipping
      currentQuantity
      unfulfilledQuantity
      originalUnitPriceSet { shopMoney { amount } }
      weight { unit value }
    }
  }
`;

export const ORDERS_QUERY = /* GraphQL */ `
  query Orders($first: Int!, $after: String, $query: String) {
    orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
      nodes { ${ORDER_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const ORDER_QUERY = /* GraphQL */ `
  query Order($id: ID!) {
    order(id: $id) { ${ORDER_FIELDS} }
  }
`;

export const SHOP_QUERY = /* GraphQL */ `
  query ShopInfo {
    shop { name myshopifyDomain }
    currentAppInstallation { accessScopes { handle } }
  }
`;

export const WEBHOOKS_QUERY = /* GraphQL */ `
  query Webhooks {
    webhookSubscriptions(first: 100) { nodes { id topic uri } }
  }
`;

export const WEBHOOK_CREATE = /* GraphQL */ `
  mutation WebhookCreate($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
      webhookSubscription { id topic uri }
      userErrors { field message }
    }
  }
`;

export const FULFILLMENT_ORDERS_QUERY = /* GraphQL */ `
  query FulfillmentOrders($id: ID!) {
    order(id: $id) {
      id
      displayFulfillmentStatus
      fulfillmentOrders(first: 20) { nodes { id status } }
    }
  }
`;

export const FULFILLMENT_CREATE = /* GraphQL */ `
  mutation FulfillmentCreate($fulfillment: FulfillmentInput!) {
    fulfillmentCreate(fulfillment: $fulfillment) {
      fulfillment { id status trackingInfo(first: 5) { company number url } }
      userErrors { field message }
    }
  }
`;

export const ORDER_WEBHOOK_TOPICS = ["ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_CANCELLED"] as const;
