/**
 * Dispatch Notification Service
 * Manages automated Telegram Bot milestone notifications when deliveries are dispatched.
 */

const { v4: uuidv4 } = require('uuid');
const db = require('../database/db');
const { logAudit } = require('./auditService');
const { sendTelegramMessage, getTelegramUrl } = require('./telegramService');

/**
 * Clean phone number if needed for reference
 */
function cleanPhoneNumber(phone) {
    if (!phone) return '';
    let digits = String(phone).replace(/[^\d+]/g, '');
    if (digits.startsWith('+')) digits = digits.substring(1);
    if (digits.startsWith('09') && digits.length === 11) {
        digits = '63' + digits.substring(1);
    } else if (digits.startsWith('9') && digits.length === 10) {
        digits = '63' + digits;
    }
    return digits;
}

/**
 * Generate formatted Telegram dispatch notice
 */
function generateDispatchAlertMessage({ client, po, dr, items = [], baseUrl = 'http://my.nkbmanufacturing.com' }) {
    const contactPerson = client?.contact_person || client?.company_name || 'Valued Client';
    const companyName = client?.company_name || 'Your Company';
    const drNumber = dr?.dr_number || 'DR-Pending';
    const poNumber = po?.po_number || 'PO-Pending';
    const deliveryDate = dr?.delivery_date || 'Today';
    const vehiclePlate = dr?.vehicle_plate || 'Company Delivery Vehicle';
    const driverName = dr?.driver_name || 'NKB Logistics Officer';

    let itemsList = '';
    if (items && items.length > 0) {
        itemsList = items.map(it => {
            const name = it.product_name || it.item_name || it.name || 'Cosmetic Item';
            const qty = Number(it.delivered_quantity || it.quantity || 0).toLocaleString();
            return `• <b>${qty} pcs</b> - ${name}`;
        }).join('\n');
    } else {
        itemsList = '• Finished cosmetics & personal care batch';
    }

    const portalUrl = `${baseUrl}/client.html?tab=dr-acceptance`;

    const message = 
`🚚 <b>NKB MANUFACTURING DISPATCH NOTICE</b>

Hello <b>${contactPerson}</b>!
Great news: Your manufacturing order for <b>${companyName}</b> is now <b>OUT FOR DELIVERY</b>!

📋 <b>Delivery Receipt:</b> ${drNumber}
📝 <b>Purchase Order:</b> ${poNumber}
📅 <b>Delivery Date:</b> ${deliveryDate}
🚛 <b>Vehicle Plate:</b> ${vehiclePlate}
👤 <b>Driver:</b> ${driverName}

📦 <b>Items Dispatched:</b>
${itemsList}

👉 <b>Track & Sign Digital Acceptance:</b>
${portalUrl}

Thank you for partnering with NKB Manufacturing Corporation!`;

    return message;
}

/**
 * Send / Record Automated Dispatch Notification Milestone via Telegram Bot
 */
async function sendAutomatedDispatchAlert({ drId, trigger = 'AUTOMATED', sentBy = null, channel = 'TELEGRAM' }) {
    const dr = db.prepare(`
        SELECT dr.*, po.po_number, c.id as client_id, c.company_name, c.contact_person, c.phone as client_phone,
               c.telegram_chat_id as client_telegram_chat_id, c.telegram_username as client_telegram_username
        FROM delivery_receipts dr
        JOIN purchase_orders po ON dr.po_id = po.id
        JOIN clients c ON dr.client_id = c.id
        WHERE dr.id = ?
    `).get(drId);

    if (!dr) {
        throw new Error('Delivery Receipt not found.');
    }

    const items = db.prepare(`
        SELECT di.*, COALESCE(poi.item_name, p.name) as product_name
        FROM delivery_items di
        JOIN products p ON di.product_id = p.id
        LEFT JOIN purchase_order_items poi ON poi.po_id = ? AND poi.product_id = di.product_id
        WHERE di.dr_id = ?
    `).all(dr.po_id, drId);

    const client = {
        company_name: dr.company_name,
        contact_person: dr.contact_person,
        phone: dr.client_phone,
        telegram_chat_id: dr.client_telegram_chat_id,
        telegram_username: dr.client_telegram_username
    };

    const message = generateDispatchAlertMessage({
        client,
        po: { po_number: dr.po_number },
        dr,
        items
    });

    const targetChat = dr.client_telegram_chat_id || dr.client_telegram_username || '';
    const telegramUrl = getTelegramUrl(targetChat, message);

    // Send directly via Telegram Bot API (uses client's chat_id or falls back to system default chat_id)
    let telegramResult = { success: false, error: 'Not attempted' };
    if (channel !== 'MILESTONE_ONLY') {
        try {
            telegramResult = await sendTelegramMessage({
                chatId: dr.client_telegram_chat_id || undefined,
                text: message,
                parseMode: 'HTML'
            });
        } catch (pushErr) {
            console.warn('[TelegramBot] Push error:', pushErr.message);
            telegramResult = { success: false, error: pushErr.message };
        }
    } else {
        telegramResult = { success: true, milestoneOnly: true };
    }

    // Insert record in dispatch_notifications
    const notifId = uuidv4();
    const effectiveChannel = channel || 'TELEGRAM';
    const recipientLabel = dr.client_telegram_username
        ? `@${dr.client_telegram_username}`
        : (dr.client_telegram_chat_id || telegramResult.chatId || 'Telegram Bot');
    const notifStatus = telegramResult.success ? 'SENT' : 'LOGGED';

    try {
        db.prepare(`
            INSERT INTO dispatch_notifications
            (id, dr_id, po_id, client_id, channel, recipient_phone, recipient_name, message, status, sent_by, sent_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
        `).run(
            notifId,
            dr.id,
            dr.po_id,
            dr.client_id,
            effectiveChannel,
            recipientLabel,
            dr.contact_person || dr.company_name,
            message,
            notifStatus,
            sentBy
        );
    } catch (insertErr) {
        console.warn('dispatch_notifications insert notice:', insertErr.message);
    }

    // Update delivery_receipts notification flags
    try {
        db.prepare(`
            UPDATE delivery_receipts
            SET telegram_notified_at = datetime('now', 'localtime'),
                dispatch_message = ?
            WHERE id = ?
        `).run(message, dr.id);
    } catch (updErr) {
        console.warn('delivery_receipts update note:', updErr.message);
    }

    return {
        success: true,
        notificationId: notifId,
        drId: dr.id,
        drNumber: dr.dr_number,
        poNumber: dr.po_number,
        recipientName: dr.contact_person || dr.company_name,
        recipientTelegram: targetChat,
        recipientChatId: dr.client_telegram_chat_id || telegramResult.chatId || null,
        channel: effectiveChannel,
        message,
        telegramUrl,
        telegramResult,
        trigger
    };
}

/**
 * Retrieve dispatch notifications history for a DR
 */
function getDispatchNotificationsForDR(drId) {
    try {
        return db.prepare(`
            SELECT * FROM dispatch_notifications
            WHERE dr_id = ?
            ORDER BY sent_at DESC
        `).all(drId);
    } catch (_) {
        return [];
    }
}

module.exports = {
    cleanPhoneNumber,
    generateDispatchAlertMessage,
    getTelegramUrl,
    sendAutomatedDispatchAlert,
    getDispatchNotificationsForDR
};
