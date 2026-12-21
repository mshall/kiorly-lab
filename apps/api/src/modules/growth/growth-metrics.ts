/**
 * Pure roll-up for the Growth performance view (GRW-P4-B1): bookings that came through the lab's own links versus orders that came through the
 * Kiorly marketplace. COUNTS ONLY: no order value, no Kiorly fee and no customer identifier is ever part of this view (a lab owes Kiorly no commission today).
 * Until the Kiorly acquisition block arrives (P4-B2) the link daily `orders` and `completed` are zero, so every Kiorly order is shown as marketplace.
 */
export interface MarketplaceOrderCounts { total: number; completed: number; rejectedOrCancelled: number }
export interface LinkCountTotals { visits: number; orders: number; completed: number }

const rate = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 1000 : null);

export function buildPerformance(kiorly: MarketplaceOrderCounts, links: LinkCountTotals) {
  const linkOrders = Math.min(links.orders, kiorly.total || links.orders);
  const linkCompleted = Math.min(links.completed, linkOrders);
  const market = { orders: Math.max(0, kiorly.total - linkOrders), completed: Math.max(0, kiorly.completed - linkCompleted) };
  return {
    providerOriginated: { orders: linkOrders, completed: linkCompleted, completionRate: rate(linkCompleted, linkOrders) },
    marketplaceOriginated: { orders: market.orders, completed: market.completed, completionRate: rate(market.completed, market.orders) },
    links: { visits: links.visits, orders: links.orders, completed: links.completed, visitToOrder: rate(links.orders, links.visits), orderToCompleted: rate(links.completed, links.orders) },
    kiorly: { orders: kiorly.total, completed: kiorly.completed, rejectedOrCancelled: kiorly.rejectedOrCancelled },
    acquisitionPending: links.orders === 0,
  };
}
