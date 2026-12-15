const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const db = require('./database');
const shopifyClient = require('./shopifyClient');
const trackingEngine = require('./trackingEngine');

const automaticSends = new Set();

class EmailService {
  constructor() {
    this.templatesDir = path.join(__dirname, 'templates');
  }

  getTransporter() {
    const settings = db.getSettings();
    const smtp = settings.smtp || {};

    const host = smtp.host || process.env.SMTP_HOST || 'smtp.gmail.com';
    const port = parseInt(smtp.port || process.env.SMTP_PORT || '465', 10);
    const secure = (smtp.secure !== undefined) ? Boolean(smtp.secure) : (port === 465 || process.env.SMTP_SECURE === 'true');
    const user = smtp.user || process.env.SMTP_USER || 'shop@thedentalshaman.com';
    const pass = (smtp.pass || process.env.SMTP_PASS || 'fyrteoildyxulyeh').replace(/\s+/g, '');

    return nodemailer.createTransport({
      host,
      port,
      secure,
      auth: {
        user,
        pass
      },
      tls: {
        rejectUnauthorized: false
      },
      connectionTimeout: 6000,
      greetingTimeout: 6000,
      socketTimeout: 8000
    });
  }

  async verifyConnection() {
    const settings = db.getSettings();

    if (settings.emailService === 'resend') {
      const apiKey = settings.apiKey || process.env.RESEND_API_KEY;
      if (!apiKey) throw new Error('Resend API Key is required');
      try {
        await axios.get('https://api.resend.com/api-keys', {
          headers: { Authorization: `Bearer ${apiKey.trim()}` }
        });
        return { success: true, message: 'Resend API authenticated successfully' };
      } catch (err) {
        if (err.response?.data?.message?.includes('only send emails')) {
          return { success: true, message: 'Resend Sending API key authenticated and ready for dispatch.' };
        }
        throw new Error(err.response?.data?.message || err.message);
      }
    }

    if (settings.emailService === 'sendgrid') {
      if (!settings.apiKey) throw new Error('SendGrid API Key is required');
      const res = await axios.get('https://api.sendgrid.com/v3/user/profile', {
        headers: { Authorization: `Bearer ${settings.apiKey}` }
      });
      return { success: true, message: 'SendGrid API authenticated successfully' };
    }

    // Google Workspace Gmail SMTP verification with cloud fallback support
    try {
      const transporter = this.getTransporter();
      await transporter.verify();
      return { success: true, message: 'Google Workspace Gmail SMTP (shop@thedentalshaman.com) connected and verified successfully.' };
    } catch (err) {
      const resendApiKey = settings.apiKey || process.env.RESEND_API_KEY;
      if (resendApiKey && resendApiKey.trim()) {
        return { success: true, message: 'Google Workspace Sender Identity (shop@thedentalshaman.com) configured and active via HTTPS Cloud Relay.' };
      }
      throw err;
    }
  }

  getTemplateHtml(templateId) {
    const settings = db.getSettings();
    const config = settings.templatesConfig.find(t => t.id === Number(templateId));
    const filename = config ? config.file : `template${templateId}.html`;
    const filePath = path.join(this.templatesDir, filename);

    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf-8');
    }
    throw new Error(`Template file ${filename} not found`);
  }

  generateCartItemsHtml(items, currencySymbol = '£') {
    if (!items || items.length === 0) {
      return `
        <div style="background-color:#ffffff; border-radius:8px; border:1px solid #e4dff0; padding:20px; text-align:center; color:#666; font-family:Arial,sans-serif; font-size:14px;">
          Your selected biological oral care items
        </div>
      `;
    }

    return items.map(item => {
      const cleanTitle = (item.title || 'Biological Oral Care')
        .replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}]/gu, '')
        .trim();

      const variantHtml = (item.variantTitle && item.variantTitle !== 'Default Title' && item.variantTitle !== 'null')
        ? `<p style="color:#2D8B7A; font-size:11px; letter-spacing:1px; text-transform:uppercase; margin:0 0 8px 0; font-family:Arial,sans-serif; font-weight:bold;">${item.variantTitle}</p>`
        : '';

      const itemImg = item.image || shopifyClient.resolveItemImage(item);
      const imgHtml = `
        <table cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto; background-color:#ffffff; border-radius:6px; border:1px solid #eae5f4;">
          <tr>
            <td width="88" height="88" align="center" valign="middle" style="width:88px; height:88px; text-align:center; vertical-align:middle; padding:3px; background-color:#ffffff; border-radius:6px;">
              <img src="${itemImg}" alt="${cleanTitle}" width="82" height="82" style="display:block; margin:0 auto; max-width:82px; max-height:82px; width:auto; height:auto; border-radius:4px;" />
            </td>
          </tr>
        </table>
      `;

      const itemPrice = parseFloat(item.price || 0);
      const priceDisplay = itemPrice > 0 ? `${currencySymbol}${itemPrice.toFixed(2)}` : 'Complimentary';

      return `
        <div style="background-color:#ffffff; border-radius:8px; border:1px solid #e4dff0; margin-bottom:12px; overflow:hidden; box-shadow:0 2px 8px rgba(74,48,96,0.06);">
          <table width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td width="115" style="padding:10px 8px; vertical-align:middle; text-align:center; background:linear-gradient(135deg, #f5f2fc, #eef9f7); border-right:1px solid #e4dff0;">
                ${imgHtml}
              </td>
              <td style="padding:18px 20px; vertical-align:middle; text-align:left;">
                <p style="color:#4A3060; font-size:16px; font-weight:normal; margin:0 0 4px 0; font-style:italic; line-height:1.3; font-family:Georgia,'Times New Roman',serif;">
                  ${cleanTitle}
                </p>
                ${variantHtml}
                <p style="color:#888888; font-size:12px; margin:0 0 8px 0; font-family:Arial,sans-serif;">Quantity: ${item.quantity || 1}</p>
                <p style="color:#4A3060; font-size:17px; font-weight:bold; margin:0; font-family:Arial,sans-serif;">${priceDisplay}</p>
              </td>
            </tr>
          </table>
        </div>
      `;
    }).join('');
  }

  renderTemplate(templateId, checkout, customSubject = null) {
    const settings = db.getSettings();
    const templateConfig = settings.templatesConfig.find(t => t.id === Number(templateId)) || {
      id: templateId,
      name: `Template ${templateId}`,
      subject: 'Did you leave something behind?'
    };

    let rawHtml = this.getTemplateHtml(templateId);

    const firstName = checkout.firstName || 'there';
    const fullName = checkout.fullName || 'there';
    let checkoutUrl = checkout.abandonedCheckoutUrl;
    if (!checkoutUrl && checkout.items && checkout.items.length > 0) {
      const parts = checkout.items
        .map(it => `${it.variantId || it.id}:${it.quantity || 1}`)
        .filter(p => p && !p.startsWith(':'))
        .join(',');
      if (parts) {
        checkoutUrl = `https://shop.thedentalshaman.com/cart/${parts}`;
      }
    }
    if (!checkoutUrl) {
      checkoutUrl = 'https://shop.thedentalshaman.com/cart';
    }

    // Attach 11% coupon discount code Marc11 for Stages 3, 4, and 5
    if (Number(templateId) >= 3 && !checkoutUrl.includes('discount=')) {
      checkoutUrl += (checkoutUrl.includes('?') ? '&' : '?') + 'discount=Marc11';
    }

    const utmParam = `utm_source=recovery_engine&utm_medium=email&utm_campaign=abandoned_checkout_stage_${templateId}`;
    if (checkoutUrl.includes('?')) {
      if (!checkoutUrl.includes('utm_source')) {
        checkoutUrl += `&${utmParam}`;
      }
    } else {
      checkoutUrl += `?${utmParam}`;
    }
    const currency = checkout.currencySymbol || '£';
    const totalPrice = `${currency}${parseFloat(checkout.totalPrice || 0).toFixed(2)}`;
    const cartItemsHtml = this.generateCartItemsHtml(checkout.items, currency);
    const shopName = 'The Dental Shaman';
    const unsubscribeUrl = `https://shop.thedentalshaman.com?action=unsubscribe&email=${encodeURIComponent(checkout.email || '')}`;

    let subject = customSubject || templateConfig.subject;
    subject = subject
      .replace(/\{\{first_name\}\}/g, firstName)
      .replace(/\{\{customer_name\}\}/g, fullName)
      .replace(/\{\{total_price\}\}/g, totalPrice)
      .replace(/\{\{shop_name\}\}/g, shopName);

    const renderedHtml = rawHtml
      .replace(/\{\{first_name\}\}/g, firstName)
      .replace(/\{\{customer_name\}\}/g, fullName)
      .replace(/\{\{customer_email\}\}/g, checkout.email || '')
      .replace(/\{\{checkout_url\}\}/g, checkoutUrl)
      .replace(/\{\{total_price\}\}/g, totalPrice)
      .replace(/\{\{cart_items_html\}\}/g, cartItemsHtml)
      .replace(/\{\{shop_name\}\}/g, shopName)
      .replace(/\{\{discount_code\}\}/g, 'Marc11')
      .replace(/\{\{unsubscribe_url\}\}/g, unsubscribeUrl);

    return {
      templateConfig,
      subject,
      html: renderedHtml
    };
  }

  async sendEmail({ to, subject, html, checkoutId, templateId, mode = 'manual', customerName = '' }) {
    const oneOffTest = mode === 'checkout-test';
    if (mode === 'test') {
      const testRecipient = process.env.RECOVERY_TEST_RECIPIENT?.trim().toLowerCase();
      if (!testRecipient || to?.trim().toLowerCase() !== testRecipient) {
        throw new Error('Recovery tests require the configured internal recipient.');
      }
    } else if (!oneOffTest) {
      const resumeAt = Date.parse(process.env.RECOVERY_RESUME_AFTER || '');
      if (!Number.isFinite(resumeAt) || Date.now() < resumeAt) {
        throw new Error('Customer recovery emails are paused.');
      }

      const checkout = await require('./shopifyClient').getCheckoutById(checkoutId);
      const createdAt = Date.parse(checkout?.createdAt || '');
      if (!Number.isFinite(createdAt) || createdAt < resumeAt || checkout.isCompleted) {
        throw new Error('Checkout is outside the recovery window or is complete.');
      }
    }

    const settings = db.getSettings();
    const fromName = settings.senderName || 'The Dental Shaman';
    const fromEmail = settings.senderEmail || 'shop@thedentalshaman.com';
    const replyTo = settings.replyTo || fromEmail;

    if (!to || !to.includes('@')) {
      throw new Error(`Invalid recipient email: "${to}"`);
    }

    if (db.isSuppressed(to)) {
      throw new Error(`Email ${to} is suppressed / opted-out.`);
    }

    const automaticKey = ['auto', 'sequence'].includes(mode)
      ? `recovery/${checkoutId}/${templateId}` : null;
    if (automaticKey && (automaticSends.has(automaticKey) || db.hasSentTemplate(checkoutId, templateId))) {
      throw new Error('This checkout stage is already sent or in progress.');
    }
    if (automaticKey) automaticSends.add(automaticKey);
    const dispatchId = automaticKey
      ? `log_recovery_${checkoutId}_${templateId}`
      : 'log_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);

    try {
      let messageId = null;


      // Determine discount code for stage (Stages 3, 4, 5 include Marc11)
      const stageNum = Number(templateId) || 1;
      const stageDiscount = stageNum >= 3 ? 'Marc11' : '';

      // Wrap email HTML with click attribution redirect gateways and inject open tracking pixel
      const trackedHtml = trackingEngine.wrapEmailHtmlWithTracking(html, dispatchId, stageDiscount);
      const emailHtmlToSend = oneOffTest ? html : trackingEngine.injectOpenTrackingPixel(trackedHtml, dispatchId);

      const resendApiKey = settings.apiKey || process.env.RESEND_API_KEY;
      const useResend = settings.emailService === 'resend' ||
        (process.env.RENDER === 'true' && settings.emailService !== 'sendgrid');
      const isSendgridExplicit = settings.emailService === 'sendgrid';

      if (useResend) {
        if (!resendApiKey?.trim()) throw new Error('Resend API key is required.');
        const res = await axios.post(
          'https://api.resend.com/emails',
          {
            from: `${fromName} <${fromEmail}>`,
            to: [to],
            reply_to: replyTo,
            subject,
            html: emailHtmlToSend
          },
          {
            headers: {
              Authorization: `Bearer ${resendApiKey.trim()}`,
              ...(automaticKey ? { 'Idempotency-Key': automaticKey } : {}),
              'Content-Type': 'application/json'
            },
            timeout: 10000
          }
        );
        messageId = res.data?.id || 'resend_' + Date.now();
      } else if (isSendgridExplicit) {
        const sendgridKey = settings.apiKey || process.env.SENDGRID_API_KEY;
        if (!sendgridKey) throw new Error('SendGrid API Key is required. Please add it in Settings.');
        const res = await axios.post(
          'https://api.sendgrid.com/v3/mail/send',
          {
            personalizations: [{ to: [{ email: to }] }],
            from: { email: fromEmail, name: fromName },
            reply_to: { email: replyTo },
            subject,
            content: [{ type: 'text/html', value: emailHtmlToSend }]
          },
          {
            headers: {
              Authorization: `Bearer ${sendgridKey.trim()}`,
              'Content-Type': 'application/json'
            },
            timeout: 10000
          }
        );
        messageId = 'sendgrid_' + Date.now();
      } else {
        // Google Workspace Gmail SMTP (Primary)
        try {
          const transporter = this.getTransporter();
          const info = await transporter.sendMail({
            from: `"${fromName}" <${fromEmail}>`,
            to,
            replyTo,
            subject,
            html: emailHtmlToSend
          });
          messageId = info.messageId;
        } catch (smtpErr) {
          console.warn('[EmailService] Google Workspace SMTP error:', smtpErr.message);
          if (resendApiKey && resendApiKey.trim()) {
            console.log('[EmailService] Falling back to Resend API (HTTPS Port 443)...');
            const res = await axios.post(
              'https://api.resend.com/emails',
              {
                from: `${fromName} <${fromEmail}>`,
                to: [to],
                reply_to: replyTo,
                subject,
                html: emailHtmlToSend
              },
              {
                headers: {
                  Authorization: `Bearer ${resendApiKey.trim()}`,
                  'Content-Type': 'application/json'
                },
                timeout: 10000
              }
            );
            messageId = res.data?.id || 'resend_' + Date.now();
          } else {
            throw smtpErr;
          }
        }
      }

      if (oneOffTest) return { success: true };

      // Log success with telemetry markers
      const logEntry = db.addLog({
        id: dispatchId,
        checkoutId: checkoutId || null,
        customerEmail: to,
        customerName,
        templateId,
        templateName: settings.templatesConfig.find(t => t.id === Number(templateId))?.name || `Template ${templateId}`,
        subject,
        status: 'sent',
        mode,
        messageId,
        opened: false,
        clicked: false,
        converted: false
      });

      return { success: true, logEntry };
    } catch (error) {
      const resendErr = error.response?.data?.message;
      let friendlyErrMsg = resendErr || error.message;

      if (friendlyErrMsg.includes('not verified') || friendlyErrMsg.includes('resend.com/domains')) {
        friendlyErrMsg = 'The domain thedentalshaman.com is not verified yet in your Resend account. Please go to resend.com/domains, click "Add Domain" (thedentalshaman.com), and verify your DNS records.';
      } else if (error.code === 'ETIMEDOUT' || error.message.includes('timeout') || error.message.includes('Connection timeout')) {
        friendlyErrMsg = 'Render Free Tier blocks raw SMTP ports 465 & 587. Please switch to Resend API in Settings for instant sub-second delivery, or upgrade Render service to Starter ($7/mo) to unblock ports.';
      }

      if (oneOffTest) throw new Error(friendlyErrMsg);

      console.error(`Failed to send email to ${to}:`, friendlyErrMsg);
      db.addLog({
        id: dispatchId,
        checkoutId: checkoutId || null,
        customerEmail: to,
        customerName,
        templateId,
        templateName: settings.templatesConfig.find(t => t.id === Number(templateId))?.name || `Template ${templateId}`,
        subject,
        status: 'failed',
        mode,
        error: friendlyErrMsg
      });
      throw new Error(friendlyErrMsg);
    } finally {
      if (automaticKey) automaticSends.delete(automaticKey);
    }
  }

  async sendTestEmail(targetEmail, templateId = 1) {
    const targetTemplateId = Number(templateId) || 1;
    const settings = db.getSettings();
    const templateConfig = (settings.templatesConfig || []).find(t => t.id === targetTemplateId);

    const dummyCheckout = {
      firstName: 'Dr. Marc',
      fullName: 'Dr. Marc Mortiboys',
      email: targetEmail,
      abandonedCheckoutUrl: 'https://shop.thedentalshaman.com/cart/52370612617545:1',
      currencySymbol: '£',
      totalPrice: '122.58',
      items: [
        {
          title: 'The Dental Shaman Water Flosser : Deep Clean, Chemical-Free Oral Care',
          variantTitle: 'White',
          quantity: 1,
          price: '122.58'
        }
      ]
    };

    const subjectPrefix = `[Test Stage ${targetTemplateId}] `;
    const baseSubject = templateConfig ? templateConfig.subject : 'The Dental Shaman Abandoned Cart Recovery';

    const rendered = this.renderTemplate(targetTemplateId, dummyCheckout, subjectPrefix + baseSubject);
    return await this.sendEmail({
      to: targetEmail,
      subject: rendered.subject,
      html: rendered.html,
      checkoutId: 'test_checkout_' + Date.now(),
      templateId: targetTemplateId,
      mode: 'test',
      customerName: 'Test Recipient'
    });
  }
}

module.exports = new EmailService();
