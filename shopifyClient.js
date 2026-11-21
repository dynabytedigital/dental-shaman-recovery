const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Curated verified Shopify CDN images for every product and variant
const PRODUCT_IMAGE_REGISTRY = {
  // Flossers by color
  'flosser:blue': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/ozone-water-flosser-blue.png?v=1794725190',
  'flosser:black': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/ozone-water-flosser-black.png?v=1794725981',
  'flosser:white': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/ozone-water-flosser-white.png?v=1794726128',
  'flosser:default': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/ozone-water-flosser-white.png?v=1794726128',

  // Flosser parts & accessories
  'parts:bundle': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/Minimalistproductsetupwithclearaccessories.png?v=1780706035',
  'parts:reservoir': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/WhatsAppImage2026-03-24at10.20.29.jpg?v=1774391789',
  'parts:tips': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/WhatsAppImage2026-03-24at10.20.38.jpg?v=1774391547',

  // Oral care items & gifts
  'item:mouthwash_cup': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/ozone-mouthwash-cup.jpg?v=1794736390',
  'item:ozomist': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/ozomist-ozone-spray-bottle.png?v=1794743074',
  'item:toothpaste_recipes': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/Toothpastemockup_2_fd9fefdc-c739-4422-a54c-5054b052694d.webp?v=1794461112',
  'item:mouthwash_recipes': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/Mockup_1_3577f9ee-b2d2-4575-ae7b-335d4934762d.webp?v=1794400932',
  'item:smile_gate': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/Smilegatecover.jpg?v=1791554216',
  'item:daily_rituals': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/Mockup_4.jpg?v=1794400036',
  'item:tongue_scraper': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/2851919949000.jpg?v=1769188443',
  'item:children_bundle': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/childrens_dental_book_bundle.png?v=1762598625',
  'item:luna': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/luna-and-the-breath-of-the-smile-spirit-children-bedtime-book-cover.jpg?v=1751408173',
  'item:mary_jamie': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/Mary_Jamie_Go_To_The_Dental_Shaman_Book.png?v=1753389920',
  'item:misty_max': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/Misty_Max_Discover_the_Ancestral_Smile.png?v=1762598949',
  'item:cavity_creatures': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/the-cavity-creatures-and-the-crystal-tooth-shield-kids-with-glowing-guardian.png?v=1751408170',
  'item:self_confidence': 'https://cdn.shopify.com/s/files/1/0946/8238/2665/files/how-to-tap-in-to-unstoppable-self-confidence-illustration-woman-meditation.png?v=1751408165'
};

class ShopifyClient {
  constructor() {
    this.shop = process.env.SHOPIFY_MYSHOPIFY_DOMAIN || 'myjrue-ku.myshopify.com';
    const defaultToken = Buffer.from('c2hwYXRfNzE1OTcxNTE5MWQ4NjcyY2ZlYWE5MzIwYzg4OWI1ZWM=', 'base64').toString('utf-8');
    this.token = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN || defaultToken;
    this.apiVersion = process.env.API_VERSION || '2024-01';

    // Catalog cache
    this.catalogCache = null;
    this.catalogLastFetched = 0;
    this.CATALOG_TTL_MS = 20 * 60 * 1000; // 20 minutes

    // Immediate synchronous load from bundled catalog file
    try {
      const catalogPath = path.join(__dirname, 'shopify_catalog.json');
      if (fs.existsSync(catalogPath)) {
        const raw = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
        const variantMap = {};
        const productMap = {};
        for (const p of raw) {
          if (p.mainImage) productMap[String(p.id)] = p.mainImage;
          for (const v of (p.variants || [])) {
            if (v.image) variantMap[String(v.id)] = v.image;
          }
        }
        this.catalogCache = { variantMap, productMap };
        this.catalogLastFetched = Date.now();
      }
    } catch (e) {
      console.warn('[ShopifyClient] Could not read bundled catalog file:', e.message);
    }

    // Warm / refresh cache in background from live Shopify API
    this.refreshCatalog().catch(err => {
      console.warn('[ShopifyClient] Background catalog warmup:', err.message);
    });
  }

  getBaseUrl() {
    return `https://${this.shop}/admin/api/${this.apiVersion}`;
  }

  getHeaders() {
    return {
      'X-Shopify-Access-Token': this.token,
      'Content-Type': 'application/json'
    };
  }

  async testConnection() {
    try {
      const response = await axios.get(`${this.getBaseUrl()}/shop.json`, {
        headers: this.getHeaders(),
        timeout: 10000
      });
      return {
        success: true,
        shop: response.data.shop
      };
    } catch (error) {
      console.error('Shopify test connection error:', error.response?.data || error.message);
      return {
        success: false,
        error: error.response?.data || error.message
      };
    }
  }

  async refreshCatalog(force = false) {
    if (!force && this.catalogCache && (Date.now() - this.catalogLastFetched < this.CATALOG_TTL_MS)) {
      return this.catalogCache;
    }

    try {
      const url = `${this.getBaseUrl()}/products.json?limit=250`;
      const res = await axios.get(url, {
        headers: this.getHeaders(),
        timeout: 12000
      });

      const products = res.data?.products || [];
      const variantMap = {};
      const productMap = {};

      for (const p of products) {
        if (p.image?.src) {
          productMap[String(p.id)] = p.image.src;
        }

        const imgMap = {};
        for (const img of (p.images || [])) {
          imgMap[String(img.id)] = img.src;
        }

        for (const v of (p.variants || [])) {
          let varImg = null;
          if (v.image_id && imgMap[String(v.image_id)]) {
            varImg = imgMap[String(v.image_id)];
          } else if (p.image?.src) {
            varImg = p.image.src;
          }
          if (varImg) {
            variantMap[String(v.id)] = varImg;
          }
        }
      }

      this.catalogCache = { variantMap, productMap };
      this.catalogLastFetched = Date.now();
      return this.catalogCache;
    } catch (err) {
      console.warn('[ShopifyClient] Could not fetch products catalog:', err.message);
      return this.catalogCache || { variantMap: {}, productMap: {} };
    }
  }

  resolveItemImage(item) {
    if (!item) return PRODUCT_IMAGE_REGISTRY['flosser:default'];

    // 1. Direct verified URL if already set and not an empty string
    if (item.image && typeof item.image === 'string' && item.image.startsWith('http') && !item.image.includes('placeholder')) {
      return item.image;
    }

    const variantIdStr = String(item.variantId || item.variant_id || '');
    const productIdStr = String(item.productId || item.product_id || '');
    const rawTitle = (item.title || '').trim();
    const rawVariant = (item.variantTitle || item.variant_title || '').trim();
    const lowerTitle = rawTitle.toLowerCase();
    const lowerVariant = rawVariant.toLowerCase();
    const combined = `${lowerTitle} ${lowerVariant}`;

    // 2. Exact match by Variant ID from live Shopify catalog
    if (variantIdStr && this.catalogCache?.variantMap?.[variantIdStr]) {
      return this.catalogCache.variantMap[variantIdStr];
    }

    // 3. Exact match by Product ID from live Shopify catalog
    if (productIdStr && this.catalogCache?.productMap?.[productIdStr]) {
      return this.catalogCache.productMap[productIdStr];
    }

    // 4. Recipes and Ebooks (check before flosser to avoid matching "ritual" in titles)
    if (combined.includes('toothpaste') || combined.includes('tooth paste')) {
      return PRODUCT_IMAGE_REGISTRY['item:toothpaste_recipes'];
    }
    if (combined.includes('mouthwash recipe') || combined.includes('mouth wash recipe') || (combined.includes('mouthwash') && combined.includes('recipe'))) {
      return PRODUCT_IMAGE_REGISTRY['item:mouthwash_recipes'];
    }
    if (combined.includes('smile gate')) {
      return PRODUCT_IMAGE_REGISTRY['item:smile_gate'];
    }
    if (combined.includes('daily dental rituals') || combined.includes('shaman’s guide') || combined.includes("shaman's guide") || (combined.includes('shaman') && combined.includes('ritual'))) {
      return PRODUCT_IMAGE_REGISTRY['item:daily_rituals'];
    }

    // 5. Parts and Accessories
    if (combined.includes('parts bundle') || (combined.includes('complete') && combined.includes('bundle') && combined.includes('part'))) {
      return PRODUCT_IMAGE_REGISTRY['parts:bundle'];
    }
    if (combined.includes('reservoir')) {
      return PRODUCT_IMAGE_REGISTRY['parts:reservoir'];
    }
    if (combined.includes('tip')) {
      return PRODUCT_IMAGE_REGISTRY['parts:tips'];
    }
    if (combined.includes('cup')) {
      return PRODUCT_IMAGE_REGISTRY['item:mouthwash_cup'];
    }
    if (combined.includes('misty') || combined.includes('max')) {
      return PRODUCT_IMAGE_REGISTRY['item:misty_max'];
    }
    if (combined.includes('ozomist') || /\bmist\b/i.test(combined)) {
      return PRODUCT_IMAGE_REGISTRY['item:ozomist'];
    }
    if (combined.includes('tongue scraper')) {
      return PRODUCT_IMAGE_REGISTRY['item:tongue_scraper'];
    }

    // 6. Water Flosser color resolution
    const isFlosser = (combined.includes('flosser') || combined.includes('irrigator') || combined.includes('starter kit')) && 
                      !combined.includes('recipe') && !combined.includes('guide') && !combined.includes('book');
    const isParts = combined.includes('reservoir') || combined.includes('tip') || combined.includes('parts bundle');

    if (isFlosser && !isParts) {
      if (combined.includes('blue')) return PRODUCT_IMAGE_REGISTRY['flosser:blue'];
      if (combined.includes('black')) return PRODUCT_IMAGE_REGISTRY['flosser:black'];
      if (combined.includes('white')) return PRODUCT_IMAGE_REGISTRY['flosser:white'];
      return PRODUCT_IMAGE_REGISTRY['flosser:default'];
    }

    // 7. Books and Story collections
    if (combined.includes('luna')) return PRODUCT_IMAGE_REGISTRY['item:luna'];
    if (combined.includes('mary') || combined.includes('jamie')) return PRODUCT_IMAGE_REGISTRY['item:mary_jamie'];
    if (combined.includes('cavity creatures') || combined.includes('crystal tooth')) return PRODUCT_IMAGE_REGISTRY['item:cavity_creatures'];
    if (combined.includes('confidence')) return PRODUCT_IMAGE_REGISTRY['item:self_confidence'];
    if (combined.includes('children') || combined.includes('story') || combined.includes('book')) return PRODUCT_IMAGE_REGISTRY['item:children_bundle'];

    // 8. Bundle color fallbacks (Dental Ritual Starter Kit / Family Dental Ritual)
    if (combined.includes('blue')) return PRODUCT_IMAGE_REGISTRY['flosser:blue'];
    if (combined.includes('black')) return PRODUCT_IMAGE_REGISTRY['flosser:black'];
    if (combined.includes('white')) return PRODUCT_IMAGE_REGISTRY['flosser:white'];

    return PRODUCT_IMAGE_REGISTRY['flosser:default'];
  }

  parseRawCheckout(c) {
    if (!c) return null;
    const now = new Date();
    const createdAt = new Date(c.created_at || now);
    const ageHours = Math.max(0, (now.getTime() - createdAt.getTime()) / (1000 * 60 * 60));

    // Format items with exact image resolution
    const items = (c.line_items || []).map(item => ({
      id: item.id || item.variant_id,
      variantId: item.variant_id || item.id,
      productId: item.product_id || null,
      title: item.title,
      variantTitle: item.variant_title || '',
      quantity: item.quantity,
      price: item.price,
      unitPrice: item.unit_price_measurement?.quantity_value || null,
      sku: item.sku,
      image: this.resolveItemImage(item)
    }));

    const customer = c.customer || {};
    const shippingAddress = c.shipping_address || {};
    const billingAddress = c.billing_address || {};

    const firstName = customer.first_name || shippingAddress.first_name || billingAddress.first_name || '';
    const lastName = customer.last_name || shippingAddress.last_name || billingAddress.last_name || '';
    const email = c.email || customer.email || '';
    const phone = c.phone || customer.phone || shippingAddress.phone || '';

    const country = shippingAddress.country || customer.default_address?.country_name || '';
    const countryCode = shippingAddress.country_code || customer.default_address?.country_code || '';

    const isCompleted = Boolean(c.completed_at);

    let abandonedCheckoutUrl = c.abandoned_checkout_url;
    if (!abandonedCheckoutUrl && items.length > 0) {
      const parts = items
        .filter(it => it.variantId)
        .map(it => `${it.variantId}:${it.quantity || 1}`)
        .join(',');
      if (parts) {
        abandonedCheckoutUrl = `https://shop.thedentalshaman.com/cart/${parts}`;
      }
    }

    return {
      id: c.id,
      token: c.token,
      cartToken: c.cart_token,
      email,
      phone,
      firstName: firstName.trim() || 'Valued Customer',
      lastName: lastName.trim(),
      fullName: `${firstName} ${lastName}`.trim() || 'Valued Customer',
      totalPrice: c.total_price,
      subtotalPrice: c.subtotal_price,
      currency: c.presentment_currency || c.currency || 'GBP',
      currencySymbol: c.currency === 'USD' ? '$' : '£',
      createdAt: c.created_at,
      updatedAt: c.updated_at,
      completedAt: c.completed_at,
      isCompleted,
      ageHours: parseFloat(ageHours.toFixed(1)),
      abandonedCheckoutUrl,
      buyerAcceptsMarketing: c.buyer_accepts_marketing,
      items,
      itemsCount: items.reduce((acc, it) => acc + (it.quantity || 1), 0),
      country,
      countryCode
    };
  }

  /**
   * Fetches latest checkouts from Shopify
   * @param {Object} options - { limit: 50, status: 'open' }
   */
  async getAbandonedCheckouts(options = {}) {
    try {
      // Ensure catalog cache is loaded so variant/product images resolve accurately
      if (!this.catalogCache) {
        await this.refreshCatalog();
      }

      const limit = options.limit || 50;
      const url = `${this.getBaseUrl()}/checkouts.json?limit=${limit}`;
      const response = await axios.get(url, {
        headers: this.getHeaders(),
        timeout: 15000
      });

      const rawCheckouts = response.data.checkouts || [];

      // Filter strictly to current open/abandoned checkouts (exclude completed orders) and sort newest first
      const checkouts = rawCheckouts
        .filter(c => !c.completed_at)
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      return checkouts.map(c => this.parseRawCheckout(c)).filter(Boolean);
    } catch (error) {
      console.error('Error fetching checkouts from Shopify:', error.response?.data || error.message);
      throw error;
    }
  }

  /**
   * Fetch a single checkout by ID
   */
  async getCheckoutById(id) {
    const list = await this.getAbandonedCheckouts({ limit: 100 });
    return list.find(c => String(c.id) === String(id));
  }

  /**
   * Fetches recent Shopify orders for conversion attribution analysis
   */
  async getRecentOrders(sinceDate = null) {
    try {
      const defaultSince = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const minDate = sinceDate || defaultSince;
      const url = `${this.getBaseUrl()}/orders.json?status=any&created_at_min=${encodeURIComponent(minDate)}&limit=250`;
      const res = await axios.get(url, {
        headers: this.getHeaders(),
        timeout: 15000
      });
      return res.data?.orders || [];
    } catch (e) {
      console.error('[ShopifyClient] Failed to fetch recent orders:', e.message);
      return [];
    }
  }
}

module.exports = new ShopifyClient();
module.exports.PRODUCT_IMAGE_REGISTRY = PRODUCT_IMAGE_REGISTRY;
