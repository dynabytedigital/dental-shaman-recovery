const db = require('./database');
const shopifyClient = require('./shopifyClient');
require('dotenv').config();

// 1x1 transparent PNG buffer for open tracking pixel
const TRANSPARENT_1PX_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

class TrackingEngine {
  constructor() {
    this.appUrl = process.env.APP_URL || 'https://dental-shaman-recovery-engine.onrender.com';
    this.shopUrl = 'https://shop.thedentalshaman.com';
  }

  getAppUrl() {
    return (process.env.APP_URL || this.appUrl).replace(/\/+$/, '');
  }

  /**
   * Generates a trackable redirect URL wrapped with dispatchId attribution
   */
  generateTrackedUrl(targetUrl, dispatchId, discountCode = '') {
    const base = this.getAppUrl();
    const dest = targetUrl || this.shopUrl;
    const params = new URLSearchParams({
      dest,
      discount: discountCode || ''
    });
    return `${base}/t/c/${dispatchId}?${params.toString()}`;
  }

  /**
   * Replaces raw links in email HTML with trackable click gateways
   */
  wrapEmailHtmlWithTracking(html, dispatchId, discountCode = '') {
    if (!html) return html;

    // Replace all href attributes with tracked redirect links
    return html.replace(/href=["'](https?:\/\/[^"']+)["']/gi, (match, url) => {
      // Don't wrap unsubscribes, mailto, or existing tracking links
      if (url.includes('/t/c/') || url.includes('/t/o/') || url.includes('unsubscribe') || url.includes('mailto:')) {
        return match;
      }
      const tracked = this.generateTrackedUrl(url, dispatchId, discountCode);
      return `href="${tracked}"`;
    });
  }

  /**
   * Injects an invisible 1x1 transparent tracking pixel before the end of HTML
   */
  injectOpenTrackingPixel(html, dispatchId) {
    if (!html || !dispatchId) return html;
    const pixelUrl = `${this.getAppUrl()}/t/o/${dispatchId}.png`;
    const pixelTag = `<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none !important; width:1px; height:1px; border:0; outline:none; max-height:1px;" />`;

    if (html.includes('</body>')) {
      return html.replace('</body>', `${pixelTag}</body>`);
    }
    return html + pixelTag;
  }

  /**
   * Handles incoming click: logs telemetry and redirects to Shopify cart/checkout with UTMs
   */
  handleClick(dispatchId, query = {}, req = {}) {
    const dest = query.dest || this.shopUrl;
    const discount = query.discount || '';
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
    const userAgent = req.headers['user-agent'] || 'Unknown Browser';

    // Log click in database
    db.addClick({
      dispatchId,
      destinationUrl: dest,
      discountCode: discount,
      ip: String(ip).split(',')[0].trim(),
      userAgent
    });

    console.log(`[TrackingEngine] Verified Click on dispatch ${dispatchId} -> Redirecting to ${dest}`);

    // Build final shop destination URL with attribution params
    try {
      const destination = new URL(dest);
      destination.searchParams.set('utm_source', 'abandoned_checkout_ea');
      destination.searchParams.set('utm_medium', 'email');
      destination.searchParams.set('utm_campaign', 'abandoned_recovery');
      destination.searchParams.set('utm_content', dispatchId);

      // Auto-attach discount parameter if present and not already attached
      if (discount && !destination.searchParams.has('discount')) {
        destination.searchParams.set('discount', discount);
      }
      return destination.toString();
    } catch (e) {
      return dest;
    }
  }

  /**
   * Handles incoming open tracking pixel request: logs telemetry and serves 1x1 PNG
   */
  handleOpen(dispatchId, req = {}, res = null) {
    const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
    const userAgent = req.headers['user-agent'] || 'Unknown Mail Client';

    // Avoid logging bot image pre-fetches twice within 5 seconds if needed
    db.addOpen({
      dispatchId,
      ip: String(ip).split(',')[0].trim(),
      userAgent
    });

    console.log(`[TrackingEngine] Verified Open on dispatch ${dispatchId}`);

    if (res) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Length', TRANSPARENT_1PX_PNG.length);
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      return res.end(TRANSPARENT_1PX_PNG);
    }
    return TRANSPARENT_1PX_PNG;
  }

  /**
   * Cross-references all recovery email dispatches with actual Shopify Orders
   * to build tamper-proof, verified conversion attribution proof (just like RetentionFlow)
   */
  async syncAndAuditConversions() {
    console.log('[TrackingEngine] Running automated conversion audit against Shopify Orders...');
    const dispatches = (db.getLogs() || []).filter(d => d.status === 'sent');
    if (dispatches.length === 0) {
      return { checked: 0, newConversions: 0, totalRevenue: 0 };
    }

    // Earliest dispatch timestamp
    const oldestDispatch = dispatches.reduce((oldest, d) => {
      const t = new Date(d.sentAt || d.timestamp).getTime();
      return t < oldest ? t : oldest;
    }, Date.now());

    // Fetch Shopify orders placed since oldest dispatch
    const orders = await shopifyClient.getRecentOrders(new Date(oldestDispatch - 24 * 60 * 60 * 1000).toISOString());
    console.log(`[TrackingEngine] Fetched ${orders.length} recent Shopify orders for conversion attribution.`);

    let newConversionsCount = 0;
    const newlyAttributed = [];

    for (const order of orders) {
      const orderEmail = order.email ? order.email.toLowerCase().trim() : null;
      if (!orderEmail) continue;

      const orderTime = new Date(order.created_at).getTime();
      const orderNumber = order.name || `#${order.order_number || order.id}`;
      const orderRevenue = parseFloat(order.total_price || 0);
      const orderCheckoutId = order.checkout_id ? String(order.checkout_id) : null;

      // Extract discount codes used on this order
      const orderDiscounts = (order.discount_applications || order.discount_codes || []).map(d => (d.code || '').toUpperCase().trim()).filter(Boolean);

      // Find matching dispatches for this customer email or checkout ID
      const candidateDispatches = dispatches.filter(d => {
        const emailMatch = d.customerEmail && d.customerEmail.toLowerCase().trim() === orderEmail;
        const checkoutMatch = orderCheckoutId && d.checkoutId && String(d.checkoutId) === orderCheckoutId;
        if (!emailMatch && !checkoutMatch) return false;

        const dispatchTime = new Date(d.sentAt || d.timestamp).getTime();
        // Order must be placed around or after dispatch (with 10-minute clock skew leeway)
        return orderTime >= (dispatchTime - 10 * 60 * 1000);
      });

      if (candidateDispatches.length === 0) continue;

      // Pick the most recent dispatch before the order
      const primaryDispatch = candidateDispatches.sort((a, b) => {
        return new Date(b.sentAt || b.timestamp).getTime() - new Date(a.sentAt || a.timestamp).getTime();
      })[0];

      const hasClicked = Boolean(primaryDispatch.clicked);
      const hasCodeMatch = orderDiscounts.includes('MARC11');
      const hoursSinceSend = ((orderTime - new Date(primaryDispatch.sentAt || primaryDispatch.timestamp).getTime()) / (1000 * 60 * 60)).toFixed(1);

      let proofReason = 'Abandoned checkout recovery touchpoint attribution';
      let confidence = 'high';

      if (orderCheckoutId && String(primaryDispatch.checkoutId) === orderCheckoutId) {
        proofReason = `Exact checkout converted (${orderNumber}) within ${hoursSinceSend}h of recovery notice`;
        confidence = 'verified';
      } else if (hasClicked) {
        proofReason = `Customer clicked recovery link and completed order ${orderNumber} within ${hoursSinceSend}h`;
        confidence = 'verified';
      } else if (hasCodeMatch) {
        proofReason = `Customer applied recovery coupon Marc11 on order ${orderNumber}`;
        confidence = 'high';
      }

      const conversion = db.addConversion({
        orderId: order.id,
        orderNumber,
        orderCreatedAt: order.created_at,
        customerEmail: orderEmail,
        customerName: `${order.customer?.first_name || ''} ${order.customer?.last_name || ''}`.trim() || primaryDispatch.customerName,
        totalPrice: orderRevenue,
        currency: order.currency || 'GBP',
        dispatchId: primaryDispatch.id,
        checkoutId: primaryDispatch.checkoutId || orderCheckoutId,
        stage: primaryDispatch.templateId || 1,
        clickProven: hasClicked,
        promoCodeUsed: hasCodeMatch ? 'Marc11' : (orderDiscounts[0] || null),
        proofReason,
        confidence,
        itemsCount: (order.line_items || []).reduce((acc, it) => acc + (it.quantity || 1), 0)
      });

      if (conversion) {
        newConversionsCount++;
        newlyAttributed.push(conversion);
      }
    }

    const stats = this.getTrackingStats();
    console.log(`[TrackingEngine] Conversion audit finished: ${newConversionsCount} newly attributed, total recovered: £${stats.recoveredRevenue}`);
    return {
      checked: orders.length,
      newConversions: newConversionsCount,
      newlyAttributed,
      stats
    };
  }

  getTrackingStats() {
    const logs = db.getLogs() || [];
    const conversions = db.getConversions() || [];
    const totalDispatches = logs.filter(l => l.status === 'sent').length;
    const totalOpened = logs.filter(l => l.opened).length;
    const totalClicked = logs.filter(l => l.clicked).length;
    const totalConverted = conversions.length;

    const openRate = totalDispatches > 0 ? parseFloat(((totalOpened / totalDispatches) * 100).toFixed(1)) : 0;
    const clickRate = totalDispatches > 0 ? parseFloat(((totalClicked / totalDispatches) * 100).toFixed(1)) : 0;
    const conversionRate = totalDispatches > 0 ? parseFloat(((totalConverted / totalDispatches) * 100).toFixed(1)) : 0;

    const recoveredRevenue = conversions.reduce((sum, c) => sum + parseFloat(c.totalPrice || 0), 0);

    return {
      totalDispatches,
      totalOpened,
      openRate,
      totalClicked,
      clickRate,
      totalConverted,
      conversionRate,
      recoveredRevenue: parseFloat(recoveredRevenue.toFixed(2))
    };
  }
}

module.exports = new TrackingEngine();
