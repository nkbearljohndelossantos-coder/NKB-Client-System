const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../database/db');
const { authenticateToken, requireRoles, enforceClientIsolation } = require('../middleware/auth');
const { canViewOrderPrices } = require('../middleware/rbac');
const { getNextDocumentNumber, previewNextDocumentNumber } = require('../services/documentNumberService');
const { logAudit } = require('../services/auditService');
const { getManilaDate, getManilaDateTime, getManilaYear } = require('../helpers/timezone');
const { sendTelegramMessage, getTelegramConfig } = require('../services/telegramService');

function formatOrderReminderTelegramHtml(poInfo) {
    const soNum = poInfo.so_number || String(poInfo.po_number || '').replace('PO-', 'SO-');
    const company = poInfo.company_name ? `\n🏢 <b>Client:</b> ${poInfo.company_name}` : '';
    const note = poInfo.reminder_note ? `\n📝 <b>Note:</b> ${poInfo.reminder_note}` : '';
    const prio = poInfo.priority_status || 'RUSH';
    return `⏰ <b>NKB PRODUCTION REMINDER</b>\n\n` +
        `📋 <b>Order:</b> ${soNum} (${poInfo.po_number})${company}\n` +
        `🔥 <b>Priority:</b> ${prio}${poInfo.is_active_today ? ' · ACTIVE TODAY' : ''}\n` +
        `🕒 <b>Scheduled:</b> ${poInfo.reminder_at || 'Now'}${note}\n\n` +
        `👉 <b>Open Board:</b> http://my.nkbmanufacturing.com/admin.html?tab=production`;
}

async function pushOrderReminderViaTelegram(database, poInfo, explicitChatId = null) {
    const text = formatOrderReminderTelegramHtml(poInfo);
    if (explicitChatId) {
        return sendTelegramMessage({ chatId: explicitChatId, text, parseMode: 'HTML' });
    }

    const chatIds = new Set();
    try {
        const recipients = database.prepare(`
            SELECT telegram_chat_id FROM users
            WHERE is_active = 1
              AND role IN ('PRODUCTION', 'ADMIN', 'SUPER_ADMIN', 'IT_ADMIN')
              AND telegram_chat_id IS NOT NULL
              AND TRIM(telegram_chat_id) != ''
        `).all();
        for (const r of recipients) {
            chatIds.add(String(r.telegram_chat_id).trim());
        }
    } catch (_) {}

    const cfg = getTelegramConfig();
    if (cfg.defaultChatId) {
        chatIds.add(String(cfg.defaultChatId).trim());
    }

    if (chatIds.size === 0) {
        // Calls sendTelegramMessage once so standardized needsChatId diagnostic is returned
        return sendTelegramMessage({ chatId: undefined, text, parseMode: 'HTML' });
    }

    const results = [];
    for (const cid of chatIds) {
        try {
            results.push(await sendTelegramMessage({ chatId: cid, text, parseMode: 'HTML' }));
        } catch (err) {
            results.push({ success: false, chatId: cid, error: err.message });
        }
    }
    const okResult = results.find(r => r.success);
    return okResult || results[0];
}

const KNOWN_PO_BRANDS = [
    'HER CHOICE PH', 'HER CHOICE', 'BELLA SKIN', 'K BELLA SKIN', 'SKEENCARE',
    'NATASHA', 'HANAPAM', 'GELIS PHARMA', 'JGLOWW', 'BRIGHTEST SKIN',
    'BRIGHTEST', 'ROYCE B', 'ELIXIA', 'ADORN', 'CUTIS ANO NE',
    'TARATITAT', 'MAGNIFIQUE WHITE', 'DREAM GIRL', 'SABELA SKIN', 'KKSKIN.PH',
    'KYLE SKIN', 'RG LOVE', 'CZAR', 'MI.SKIN', 'EIGHT',
    'BEAUTAIN', 'BIOESSENCE', 'INTIMATE WHITE', 'JLS NO BRAND'
].sort((a, b) => b.length - a.length);

function cleanItemNameForVyuceutical(rawName) {
    if (!rawName) return null;
    return rawName.trim();
}

function normalizeReminderDateTime(str) {
    if (!str) return null;
    const s = String(str).trim().replace('T', ' ');
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} 00:00:00`;
    if (/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}$/.test(s)) return `${s}:00`;
    return s;
}

/**
 * Evaluates all open Sales Orders with a scheduled reminder_at.
 * When the reminder time is reached (or due today), automatically escalates
 * priority_status (e.g., to RUSH or PRIORITIZED), marks is_active_today = 1 if configured,
 * moves the order up in the queue, and sends a Telegram Bot reminder.
 */
function evaluateOrderRemindersAndAutoPrioritize(database = db) {
    const now = getManilaDateTime();
    const today = getManilaDate();
    const escalated = [];

    try {
        const dueReminders = database.prepare(`
            SELECT po.id, po.po_number, po.so_number, po.priority_status, po.priority_order, po.is_active_today,
                   po.reminder_at, po.auto_priority_target, po.auto_active_today, po.reminder_note, po.reminder_triggered,
                   c.company_name
            FROM purchase_orders po
            LEFT JOIN clients c ON po.client_id = c.id
            WHERE po.status NOT IN ('COMPLETED', 'CANCELLED', 'VOIDED')
              AND po.reminder_at IS NOT NULL
              AND po.reminder_at != ''
              AND COALESCE(po.reminder_triggered, 0) = 0
        `).all();

        for (const po of dueReminders) {
            const normRem = normalizeReminderDateTime(po.reminder_at);
            if (!normRem) continue;

            // Trigger automatic prioritizing when reminder timestamp is reached
            if (normRem <= now) {
                const target = (po.auto_priority_target && ['RUSH', 'PRIORITIZED'].includes(String(po.auto_priority_target).toUpperCase()))
                    ? String(po.auto_priority_target).toUpperCase()
                    : 'RUSH';
                const currentPrio = po.priority_status || 'NORMAL';
                const newPrio = (currentPrio === 'RUSH') ? 'RUSH' : target;
                const newActiveToday = (po.auto_active_today === undefined || po.auto_active_today === null || Number(po.auto_active_today) === 1 || normRem.startsWith(today))
                    ? 1
                    : (Number(po.is_active_today) ? 1 : 0);

                const minRow = database.prepare('SELECT MIN(COALESCE(priority_order, 100)) as min_ord FROM purchase_orders').get();
                const newOrder = Math.max(1, (minRow && minRow.min_ord != null ? Number(minRow.min_ord) : 10) - 1);

                database.prepare(`
                    UPDATE purchase_orders
                    SET priority_status = ?,
                        priority_order = ?,
                        is_active_today = ?,
                        reminder_triggered = 1,
                        updated_at = ?
                    WHERE id = ?
                `).run(newPrio, newOrder, newActiveToday, now, po.id);

                const info = {
                    id: po.id,
                    po_number: po.po_number,
                    so_number: po.so_number || po.po_number.replace('PO-', 'SO-'),
                    company_name: po.company_name,
                    priority_status: newPrio,
                    is_active_today: newActiveToday,
                    reminder_at: normRem,
                    reminder_note: po.reminder_note
                };
                escalated.push(info);

                // Push directly via Telegram Bot asynchronously (do not block sync query)
                if (process.env.NODE_ENV !== 'test') {
                    pushOrderReminderViaTelegram(database, info).catch(err =>
                        console.warn('[TelegramBot] SO reminder push note:', err.message)
                    );
                }
            }
        }
    } catch (err) {
        console.warn('evaluateOrderRemindersAndAutoPrioritize note:', err.message);
    }

    return escalated;
}

/**
 * GET /api/orders
 * Supports filtering by client, status, search
 */
router.get('/', authenticateToken, enforceClientIsolation, (req, res) => {
    const { status, clientId, search, category } = req.query;

    // Automatically evaluate any due SO reminders & auto-prioritize before returning queue
    evaluateOrderRemindersAndAutoPrioritize(db);

    let query = `
        SELECT po.*, c.company_name, c.contact_person, c.email as client_email, c.phone as client_phone, c.address as client_address, c.tin as client_tin, c.is_vyuceutical_ops,
               COALESCE(oc.color, po.category_color, '#8b5cf6') as effective_category_color,
               (SELECT COUNT(*) FROM purchase_order_items WHERE po_id = po.id) as items_count,
               (SELECT SUM(target_quantity) FROM purchase_order_items WHERE po_id = po.id) as total_target_quantity,
               (SELECT COUNT(*) FROM job_orders WHERE po_id = po.id) as jo_count,
               (SELECT COUNT(*) FROM delivery_receipts WHERE po_id = po.id) as dr_count,
               (SELECT COUNT(*) FROM sales_invoices WHERE po_id = po.id) as invoice_count,
               (SELECT COUNT(*) FROM supply_requests WHERE po_id = po.id) as supply_requests_count,
               (SELECT name FROM users WHERE id = po.accounting_confirmed_by) as accounting_confirmed_by_name,
               (SELECT name FROM users WHERE id = po.inventory_confirmed_by) as inventory_confirmed_by_name
        FROM purchase_orders po
        JOIN clients c ON po.client_id = c.id
        LEFT JOIN order_categories oc ON (po.category IS NOT NULL AND LOWER(po.category) = LOWER(oc.name))
        WHERE 1=1
    `;
    const params = [];

    // Client isolation check
    if (req.user.role === 'CLIENT') {
        query += ' AND po.client_id = ?';
        params.push(req.clientId);
    } else if (clientId) {
        query += ' AND po.client_id = ?';
        params.push(clientId);
    }

    if (status) {
        query += ' AND po.status = ?';
        params.push(status);
    }

    if (category) {
        query += ' AND LOWER(po.category) = LOWER(?)';
        params.push(category);
    }

    if (search) {
        query += ' AND (po.po_number LIKE ? OR po.so_number LIKE ? OR po.customer_po_number LIKE ? OR c.company_name LIKE ? OR po.notes LIKE ? OR po.category LIKE ?)';
        const term = `%${search}%`;
        params.push(term, term, term, term, term, term);
    }

    query += ' ORDER BY po.po_number DESC, po.created_at DESC';
    const orders = db.prepare(query).all(...params);

    // Attach ordered products separately to each PO
    for (const po of orders) {
        po.items = db.prepare(`
            SELECT poi.*, COALESCE(p.name, poi.item_name) as product_name, p.sku, p.unit, COALESCE(p.size, '') as size, p.category, p.formula_code, p.shelf_life_months,
                   (
                       SELECT COALESCE(SUM(di.delivered_quantity), 0)
                       FROM delivery_items di
                       JOIN delivery_receipts dr ON di.dr_id = dr.id
                       WHERE dr.po_id = poi.po_id AND di.product_id = poi.product_id AND dr.status != 'CANCELLED'
                   ) as total_delivered,
                   (
                       SELECT COALESCE(SUM(COALESCE(by.actual_yield, pb.actual_yield, 0)), 0)
                       FROM job_orders jo
                       JOIN production_batches pb ON pb.jo_id = jo.id AND pb.status IN ('QC_PASSED', 'APPROVED_FOR_DISPATCH', 'COMPLETED')
                       LEFT JOIN batch_yields by ON by.batch_id = pb.id
                       WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id
                   ) as total_produced,
                   (SELECT jo.id FROM job_orders jo WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY jo.created_at DESC LIMIT 1) as jo_id,
                   (SELECT jo.jo_number FROM job_orders jo WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY jo.created_at DESC LIMIT 1) as jo_number,
                   (SELECT jo.status FROM job_orders jo WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY jo.created_at DESC LIMIT 1) as jo_status,
                   (SELECT pb.id FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as batch_id,
                   (SELECT pb.batch_number FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as batch_number,
                   (SELECT pb.status FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as batch_status,
                   (SELECT pb.actual_yield FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as actual_yield,
                   (SELECT dr.dr_number FROM delivery_items di JOIN delivery_receipts dr ON di.dr_id = dr.id WHERE di.batch_id = (SELECT pb2.id FROM production_batches pb2 JOIN job_orders jo2 ON pb2.jo_id = jo2.id WHERE jo2.po_id = poi.po_id AND jo2.product_id = poi.product_id ORDER BY pb2.created_at DESC LIMIT 1) LIMIT 1) as dr_number,
                   (SELECT dr.status FROM delivery_items di JOIN delivery_receipts dr ON di.dr_id = dr.id WHERE di.batch_id = (SELECT pb2.id FROM production_batches pb2 JOIN job_orders jo2 ON pb2.jo_id = jo2.id WHERE jo2.po_id = poi.po_id AND jo2.product_id = poi.product_id ORDER BY pb2.created_at DESC LIMIT 1) LIMIT 1) as dr_status
            FROM purchase_order_items poi
            JOIN products p ON poi.product_id = p.id
            WHERE poi.po_id = ?
            ORDER BY poi.rowid ASC
        `).all(po.id);
    }

    const canSeePrices = canViewOrderPrices(req.user.role);
    if (!canSeePrices) {
        for (const po of orders) {
            po.subtotal = null;
            po.tax_percent = null;
            po.tax_amount = null;
            po.grand_total = null;
            if (po.items && Array.isArray(po.items)) {
                for (const it of po.items) {
                    it.unit_price = null;
                    it.subtotal = null;
                }
            }
        }
    }

    // Attach operator monitoring notes for all orders
    try {
        const allNotes = db.prepare('SELECT * FROM po_operator_notes ORDER BY created_at ASC').all();
        const notesByPoId = {};
        for (const n of allNotes) {
            if (!notesByPoId[n.po_id]) notesByPoId[n.po_id] = [];
            notesByPoId[n.po_id].push(n);
        }
        for (const po of orders) {
            po.operator_notes = notesByPoId[po.id] || [];
        }
    } catch (_) {
        for (const po of orders) {
            po.operator_notes = po.operator_notes || [];
        }
    }

    return res.json({ success: true, data: orders });
});

/**
 * GET /api/orders/supervisor-reminders
 * Evaluates due reminders, triggers automatic prioritizing, and returns supervisor notifications
 * for orders that need to be done today and competing prioritized work in the queue.
 */
router.get('/supervisor-reminders', authenticateToken, (req, res) => {
    const allowedRoles = ['PRODUCTION', 'SUPER_ADMIN', 'ADMIN', 'CEO', 'COO', 'IT_ADMIN'];
    if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ success: false, error: 'Only Production Supervisor or Executives can access supervisor queue reminders.' });
    }

    const newlyEscalated = evaluateOrderRemindersAndAutoPrioritize(db);
    const now = getManilaDateTime();
    const today = getManilaDate();

    const openOrders = db.prepare(`
        SELECT po.id, po.po_number, po.so_number, po.status, po.priority_status, po.priority_order,
               po.is_active_today, po.production_notes, po.reminder_at, po.auto_priority_target,
               po.auto_active_today, po.reminder_note, po.reminder_triggered, po.reminder_dismissed,
               c.company_name,
               (SELECT SUM(target_quantity) FROM purchase_order_items WHERE po_id = po.id) as total_target_quantity
        FROM purchase_orders po
        JOIN clients c ON po.client_id = c.id
        WHERE po.status NOT IN ('COMPLETED', 'CANCELLED', 'VOIDED')
        ORDER BY po.is_active_today DESC,
                 CASE COALESCE(po.priority_status, 'NORMAL')
                     WHEN 'RUSH' THEN 1
                     WHEN 'PRIORITIZED' THEN 2
                     WHEN 'NORMAL' THEN 3
                     WHEN 'ON_HOLD' THEN 4
                     ELSE 3
                 END ASC,
                 COALESCE(po.priority_order, 100) ASC
    `).all();

    const dueTodayOrTriggered = openOrders.filter(o => {
        if (Number(o.reminder_dismissed) === 1) return false;
        if (!o.reminder_at) return false;
        const norm = normalizeReminderDateTime(o.reminder_at);
        return norm && (norm <= now || norm.startsWith(today) || Number(o.reminder_triggered) === 1);
    });

    const upcomingReminders = openOrders.filter(o => {
        if (!o.reminder_at) return false;
        const norm = normalizeReminderDateTime(o.reminder_at);
        return norm && norm > now && !norm.startsWith(today);
    });

    const rushOrders = openOrders.filter(o => o.priority_status === 'RUSH');
    const prioritizedOrders = openOrders.filter(o => o.priority_status === 'PRIORITIZED');
    const activeTodayOrders = openOrders.filter(o => Number(o.is_active_today) === 1);
    const highPriorityQueue = openOrders.filter(o => o.priority_status === 'RUSH' || o.priority_status === 'PRIORITIZED' || Number(o.is_active_today) === 1);

    const hasMorePrioritizedWork = highPriorityQueue.length > 1;
    const topOrder = openOrders[0] || null;

    let advisoryMessage = '';
    if (dueTodayOrTriggered.length > 0 && hasMorePrioritizedWork) {
        advisoryMessage = `🔔 ${dueTodayOrTriggered.length} Sales Order(s) need to be done today (${dueTodayOrTriggered.map(o => o.so_number || o.po_number).join(', ')}) AND you have ${rushOrders.length} Rush + ${prioritizedOrders.length} Prioritized orders competing in the queue!`;
    } else if (dueTodayOrTriggered.length > 0) {
        advisoryMessage = `🔔 ${dueTodayOrTriggered.length} Sales Order(s) scheduled via reminder need to be done today (${dueTodayOrTriggered.map(o => o.so_number || o.po_number).join(', ')}).`;
    } else if (hasMorePrioritizedWork) {
        advisoryMessage = `⚡ Workload Alert: You have ${highPriorityQueue.length} high-priority Sales Orders (${rushOrders.length} Rush, ${prioritizedOrders.length} Prioritized, ${activeTodayOrders.length} Active Today). Top in queue: ${topOrder ? (topOrder.so_number || topOrder.po_number) : 'N/A'}.`;
    }

    return res.json({
        success: true,
        data: {
            now,
            today,
            newlyEscalated,
            dueTodayOrTriggered,
            upcomingReminders,
            rushCount: rushOrders.length,
            prioritizedCount: prioritizedOrders.length,
            activeTodayCount: activeTodayOrders.length,
            hasMorePrioritizedWork,
            topQueueOrder: topOrder ? (topOrder.so_number || topOrder.po_number) : null,
            advisoryMessage
        }
    });
});

/**
 * POST /api/orders/:id/send-telegram-reminder
 * Manually push a Sales Order reminder directly via Telegram Bot
 */
router.post('/:id/send-telegram-reminder', authenticateToken, async (req, res) => {
    try {
        const po = db.prepare(`
            SELECT po.*, c.company_name
            FROM purchase_orders po
            LEFT JOIN clients c ON po.client_id = c.id
            WHERE po.id = ?
        `).get(req.params.id);

        if (!po) {
            return res.status(404).json({ success: false, error: 'Order not found.' });
        }

        const { chat_id } = req.body || {};
        const result = await pushOrderReminderViaTelegram(db, {
            id: po.id,
            po_number: po.po_number,
            so_number: po.so_number || po.po_number.replace('PO-', 'SO-'),
            company_name: po.company_name,
            priority_status: po.priority_status || 'RUSH',
            is_active_today: po.is_active_today,
            reminder_at: po.reminder_at || getManilaDateTime(),
            reminder_note: po.reminder_note
        }, chat_id || null);

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'SEND_SO_TELEGRAM_REMINDER',
            entityType: 'PURCHASE_ORDER',
            entityId: po.po_number,
            details: { chat_id: chat_id || null, result },
            ipAddress: req.ip
        });

        return res.json({
            success: !!result?.success,
            telegramSent: !!result?.success,
            needsChatId: !!result?.needsChatId,
            botUsername: result?.botUsername || 'NKBManufbot',
            message: result?.success
                ? `Telegram Bot reminder sent for ${po.so_number || po.po_number}!`
                : (result?.error || 'Could not send Telegram reminder.'),
            data: result
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * GET /api/orders/export
 * Outbound API for exporting purchase orders
 */
router.get('/export', authenticateToken, (req, res) => {
    try {
        const query = `
            SELECT po.id, po.po_number, po.so_number, po.customer_po_number, c.company_name as client_name,
                   po.po_date, po.expected_delivery_date, po.form_of_payment,
                   po.status, po.subtotal, po.tax_amount, po.grand_total,
                   po.downpayment_type, po.downpayment_value, po.downpayment_amount,
                   COALESCE(po.payment_made, 0) as payment_made,
                   po.notes, po.created_at, po.updated_at,
                   (SELECT GROUP_CONCAT(COALESCE(poi.item_name, p.name) || ' (' || poi.target_quantity || ' ' || COALESCE(p.unit, 'pcs') || CASE WHEN poi.delivery_date IS NOT NULL AND poi.delivery_date != '' THEN ', Due: ' || poi.delivery_date ELSE '' END || ')', '; ')
                    FROM purchase_order_items poi
                    LEFT JOIN products p ON poi.product_id = p.id
                    WHERE poi.po_id = po.id) as items_summary
            FROM purchase_orders po
            LEFT JOIN clients c ON po.client_id = c.id
            ORDER BY po.created_at DESC
        `;
        const orders = db.prepare(query).all();

        return res.json({
            success: true,
            count: orders.length,
            data: orders
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * GET /api/orders/next-number
 * Retrieve next auto-generated sequential PO & SO number for creation preview
 */
router.get('/next-number', authenticateToken, (req, res) => {
    try {
        const poNumber = previewNextDocumentNumber('PO');
        const soNumber = poNumber.replace('PO-', 'SO-');
        return res.json({
            success: true,
            data: {
                po_number: poNumber,
                so_number: soNumber
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: 'Failed to preview next PO number' });
    }
});

/**
 * GET /api/orders/:id
 * Retrieve PO details, line items, linked Job Orders, DRs, and Invoices
 */
router.get('/:id', authenticateToken, enforceClientIsolation, (req, res) => {
    const { id } = req.params;

    const po = db.prepare(`
        SELECT po.*, c.company_name, c.contact_person, c.email as client_email, c.phone as client_phone, c.address as client_address, c.tin as client_tin, c.is_vyuceutical_ops,
               COALESCE(oc.color, po.category_color, '#8b5cf6') as effective_category_color,
               u.name as creator_name,
               u2.name as approver_name
        FROM purchase_orders po
        JOIN clients c ON po.client_id = c.id
        LEFT JOIN order_categories oc ON (po.category IS NOT NULL AND LOWER(po.category) = LOWER(oc.name))
        LEFT JOIN users u ON po.created_by = u.id
        LEFT JOIN users u2 ON po.approved_by = u2.id
        WHERE po.id = ?
    `).get(id);

    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (req.user.role === 'CLIENT' && po.client_id !== req.clientId) {
        return res.status(403).json({ success: false, error: 'Access denied.', code: 'FORBIDDEN' });
    }

    // Line items with detailed product specifications and manufacturing lineage
    const items = db.prepare(`
        SELECT poi.*, 
               CASE 
                   WHEN poi.item_name IS NOT NULL AND poi.item_name != '' AND (p.name LIKE '%' || poi.item_name AND p.name != poi.item_name) THEN p.name
                   ELSE COALESCE(poi.item_name, cpp.custom_name, p.name)
               END as product_name, 
               COALESCE(cpp.custom_sku, p.sku) as sku, 
               p.unit, 
               COALESCE(NULLIF(poi.size, ''), p.size, '') as size,
               p.category, 
               COALESCE(cpp.custom_formula_code, p.formula_code) as formula_code, 
               p.shelf_life_months,
               (SELECT SUM(di.delivered_quantity) 
                FROM delivery_items di 
                JOIN delivery_receipts d ON di.dr_id = d.id 
                WHERE d.po_id = poi.po_id AND di.product_id = poi.product_id) as actual_delivered_total,
               (SELECT SUM(di.accepted_quantity) 
                FROM delivery_items di 
                JOIN delivery_receipts d ON di.dr_id = d.id 
                WHERE d.po_id = poi.po_id AND di.product_id = poi.product_id AND d.status IN ('ACCEPTED', 'INVOICED')) as actual_accepted_total,
               (SELECT jo.jo_number FROM job_orders jo WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY jo.created_at DESC LIMIT 1) as jo_number,
               (SELECT jo.status FROM job_orders jo WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY jo.created_at DESC LIMIT 1) as jo_status,
               (SELECT jo.assigned_team FROM job_orders jo WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id ORDER BY jo.created_at DESC LIMIT 1) as assigned_team,
               (SELECT pb.batch_number FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as batch_number,
               (SELECT pb.status FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as batch_status,
               (SELECT pb.actual_yield FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as actual_yield,
               (SELECT pb.variance_percent FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as variance_percent,
               (SELECT pb.compounding_operator FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as compounding_operator,
               (SELECT pb.bottling_lead FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as bottling_lead,
               (SELECT pb.qc_inspector FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as qc_inspector,
               (SELECT pb.line_assignment FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as line_assignment,
               (SELECT pb.qc_notes FROM production_batches pb JOIN job_orders jo ON pb.jo_id = jo.id WHERE jo.po_id = poi.po_id AND pb.product_id = poi.product_id ORDER BY pb.created_at DESC LIMIT 1) as qc_notes,
               (SELECT dr.dr_number FROM delivery_items di JOIN delivery_receipts dr ON di.dr_id = dr.id WHERE dr.po_id = poi.po_id AND di.product_id = poi.product_id ORDER BY dr.created_at DESC LIMIT 1) as dr_number,
               (SELECT dr.status FROM delivery_items di JOIN delivery_receipts dr ON di.dr_id = dr.id WHERE dr.po_id = poi.po_id AND di.product_id = poi.product_id ORDER BY dr.created_at DESC LIMIT 1) as dr_status
        FROM purchase_order_items poi
        JOIN products p ON poi.product_id = p.id
        LEFT JOIN client_product_prices cpp ON cpp.product_id = p.id AND cpp.client_id = ?
        WHERE poi.po_id = ?
        ORDER BY poi.rowid ASC
    `).all(po.client_id, id);

    // Job Orders
    const jobOrders = db.prepare(`
        SELECT jo.*, 
               COALESCE((SELECT cpp2.custom_name FROM client_product_prices cpp2 WHERE cpp2.product_id = p.id AND cpp2.client_id = ? LIMIT 1), p.name) as product_name, 
               p.sku,
               (SELECT actual_yield FROM production_batches WHERE jo_id = jo.id ORDER BY created_at DESC LIMIT 1) as latest_yield
        FROM job_orders jo
        JOIN products p ON jo.product_id = p.id
        WHERE jo.po_id = ?
        ORDER BY jo.created_at ASC
    `).all(po.client_id, id);

    // Delivery Receipts
    const deliveries = db.prepare(`
        SELECT dr.*,
               (SELECT SUM(delivered_quantity) FROM delivery_items WHERE dr_id = dr.id) as total_delivered,
               (SELECT SUM(accepted_quantity) FROM delivery_items WHERE dr_id = dr.id) as total_accepted
        FROM delivery_receipts dr
        WHERE dr.po_id = ?
        ORDER BY dr.created_at ASC
    `).all(id);

    // Invoices
    const invoices = db.prepare(`
        SELECT * FROM sales_invoices WHERE po_id = ? ORDER BY created_at ASC
    `).all(id);

    const invoicePaid = invoices.reduce((sum, inv) => sum + (parseFloat(inv.paid_amount) || 0), 0);
    const directPoPayment = parseFloat(po.payment_made) || 0;
    const totalPaid = Math.max(directPoPayment, invoicePaid);
    po.payment_made = totalPaid;
    po.paid_amount = totalPaid;
    po.total_balance = Math.max(0, (parseFloat(po.grand_total) || 0) - totalPaid);

    const canSeePrices = canViewOrderPrices(req.user.role);
    if (!canSeePrices) {
        po.subtotal = null;
        po.tax_percent = null;
        po.tax_amount = null;
        po.grand_total = null;
        if (items && Array.isArray(items)) {
            for (const it of items) {
                it.unit_price = null;
                it.subtotal = null;
            }
        }
    }

    let operatorNotes = [];
    try {
        operatorNotes = db.prepare('SELECT * FROM po_operator_notes WHERE po_id = ? ORDER BY created_at ASC').all(id);
    } catch (_) {}

    return res.json({
        success: true,
        data: {
            ...po,
            items,
            jobOrders,
            deliveries,
            invoices: canSeePrices ? invoices : [],
            operator_notes: operatorNotes
        }
    });
});

/**
 * POST /api/orders
 * Create a new Purchase Order
 */
router.post('/', authenticateToken, enforceClientIsolation, (req, res) => {
    let { client_id, expected_delivery_date, tolerance_percent, billing_policy, notes, form_of_payment, items, tax_percent, category, category_color, is_buffer_stock, downpayment_type, downpayment_value, downpayment_amount, payment_made } = req.body;
    let customer_po_number = req.body.customer_po_number || req.body.client_po_number || req.body.customer_po || null;
    if (typeof customer_po_number === 'string') {
        customer_po_number = customer_po_number.trim() || null;
    }
    if (form_of_payment === undefined && req.body.terms !== undefined) {
        form_of_payment = req.body.terms;
    }

    const isBufferStock = (is_buffer_stock === true || is_buffer_stock === 1 || is_buffer_stock === '1' || is_buffer_stock === 'true') ? 1 : 0;
    if (isBufferStock) {
        if (!billing_policy) billing_policy = 'FIXED_PO_BUFFER';
        if (!category) category = 'Buffer Stocks';
    }

    if (req.user.role === 'CLIENT') {
        client_id = req.clientId;
    }

    if (!client_id) {
        return res.status(400).json({ success: false, error: 'Client ID is required.' });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, error: 'At least one order item is required.' });
    }

    // Get client details for default tolerance and billing policy if not provided
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(client_id);
    if (!client) {
        return res.status(404).json({ success: false, error: 'Client not found.' });
    }

    const tolerance = (tolerance_percent !== undefined && tolerance_percent !== null && !isNaN(parseFloat(tolerance_percent))) 
        ? parseFloat(tolerance_percent) 
        : ((client && client.default_tolerance_percent) ? client.default_tolerance_percent : 10.0);
    const policy = billing_policy || client.default_billing_policy || 'ACTUAL_DELIVERY';
    const taxRate = tax_percent !== undefined ? parseFloat(tax_percent) : 0.0;

    const createOrderTx = db.transaction(() => {
        const poId = uuidv4();
        const poNumber = getNextDocumentNumber('PO');

        let subtotal = 0.0;
        const processedItems = [];

        for (const item of items) {
            const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
            if (!product) {
                throw new Error(`Invalid product ID: ${item.product_id}`);
            }

            const targetQty = parseInt(item.target_quantity);
            if (isNaN(targetQty) || targetQty <= 0) {
                throw new Error('Target quantity must be greater than 0.');
            }

            // Resolve client-specific assignment and price
            const assignment = db.prepare('SELECT custom_price, custom_name, is_active FROM client_product_prices WHERE client_id = ? AND product_id = ?').get(client_id, item.product_id);
            const hasAssigned = db.prepare('SELECT COUNT(*) as cnt FROM client_product_prices WHERE client_id = ? AND is_active = 1').get(client_id)?.cnt > 0;
            
            if (hasAssigned && req.user.role === 'CLIENT' && (!assignment || assignment.is_active !== 1)) {
                throw new Error(`Product "${product.name}" (${product.sku}) is not assigned to your client account.`);
            }

            const isStaff = ['ADMIN', 'SUPER_ADMIN', 'IT_ADMIN', 'ACCOUNTING'].includes(req.user.role);
            let unitPrice;
            if (isStaff && item.unit_price !== undefined && item.unit_price !== null && !isNaN(parseFloat(item.unit_price))) {
                unitPrice = Math.max(0, Math.round(parseFloat(item.unit_price) * 100) / 100);
                // Persist / update custom pricing for this client so future orders remember it
                if (item.save_custom_price !== false) {
                    const existingCpp = db.prepare('SELECT id FROM client_product_prices WHERE client_id = ? AND product_id = ?').get(client_id, product.id);
                    if (existingCpp) {
                        db.prepare(`
                            UPDATE client_product_prices 
                            SET custom_price = ?, is_active = 1, updated_at = datetime('now', 'localtime') 
                            WHERE id = ?
                        `).run(unitPrice, existingCpp.id);
                    } else {
                        db.prepare(`
                            INSERT INTO client_product_prices 
                            (id, client_id, product_id, custom_price, is_active) 
                            VALUES (?, ?, ?, ?, 1)
                        `).run(uuidv4(), client_id, product.id, unitPrice);
                    }
                }
            } else {
                const expectedClientPrice = (assignment && assignment.custom_price !== null && assignment.custom_price !== undefined) ? assignment.custom_price : product.default_price;
                unitPrice = Math.round((Number(expectedClientPrice) || 0) * 100) / 100;
            }

            const lineSubtotal = Math.round(targetQty * unitPrice * 100) / 100;
            subtotal += lineSubtotal;

            // Compute agreed tolerance bounds
            const minQty = Math.floor(targetQty * (1 - tolerance / 100));
            const maxQty = Math.ceil(targetQty * (1 + tolerance / 100));

            let finalItemName = (item.item_name && item.item_name.trim()) ? item.item_name.trim() : product.name;
            const itemDeliveryDate = (item.delivery_date !== undefined && item.delivery_date !== null && String(item.delivery_date).trim() !== '')
                ? String(item.delivery_date).trim()
                : ((item.expected_delivery_date !== undefined && item.expected_delivery_date !== null && String(item.expected_delivery_date).trim() !== '') ? String(item.expected_delivery_date).trim() : null);
            const itemSize = (item.size !== undefined && item.size !== null && String(item.size).trim() !== '')
                ? String(item.size).trim()
                : ((item.net_content !== undefined && item.net_content !== null && String(item.net_content).trim() !== '')
                    ? String(item.net_content).trim()
                    : (product.size || null));

            processedItems.push({
                id: uuidv4(),
                poId,
                productId: product.id,
                itemName: finalItemName,
                targetQuantity: targetQty,
                minAllowedQuantity: minQty,
                maxAllowedQuantity: maxQty,
                unitPrice,
                subtotal: lineSubtotal,
                deliveryDate: itemDeliveryDate,
                size: itemSize
            });
        }

        const taxAmount = Math.round(((subtotal * taxRate) / 100) * 100) / 100;
        const grandTotal = Math.round((subtotal + taxAmount) * 100) / 100;

        const dpType = (String(downpayment_type || '').toUpperCase() === 'AMOUNT') ? 'AMOUNT' : 'PERCENTAGE';
        let dpVal = (downpayment_value !== undefined && downpayment_value !== null && !isNaN(parseFloat(downpayment_value)))
            ? Math.max(0, parseFloat(downpayment_value))
            : 0.0;
        let dpAmount = 0.0;
        if (dpType === 'PERCENTAGE') {
            dpAmount = Math.round(((grandTotal * dpVal) / 100) * 100) / 100;
        } else {
            dpAmount = (downpayment_amount !== undefined && downpayment_amount !== null && !isNaN(parseFloat(downpayment_amount)))
                ? Math.max(0, parseFloat(downpayment_amount))
                : dpVal;
            dpVal = dpAmount;
        }

        const recordedPaymentMade = (payment_made !== undefined && payment_made !== null && !isNaN(parseFloat(payment_made)))
            ? Math.max(0, parseFloat(payment_made))
            : (dpAmount > 0 ? dpAmount : 0.0);

        // Auto-assign category if not explicitly provided
        let finalCategory = category || null;
        let finalCategoryColor = category_color || null;

        if (!finalCategory && processedItems.length > 0) {
            try {
                const textToScan = processedItems.map(p => (p.itemName || '')).join(' ').toLowerCase();
                const allCats = db.prepare('SELECT name, color FROM order_categories').all();
                for (const cat of allCats) {
                    if (textToScan.includes(cat.name.toLowerCase())) {
                        finalCategory = cat.name;
                        finalCategoryColor = cat.color;
                        break;
                    }
                }
            } catch (catErr) {
                console.warn('Category auto-detection note:', catErr.message);
            }
        }

        if (!finalCategory) {
            finalCategory = 'Perfume & Fragrance';
            finalCategoryColor = '#8b5cf6';
        } else if (!finalCategoryColor) {
            try {
                const row = db.prepare('SELECT color FROM order_categories WHERE LOWER(name) = LOWER(?)').get(finalCategory);
                finalCategoryColor = row ? row.color : '#8b5cf6';
            } catch (e) {
                finalCategoryColor = '#8b5cf6';
            }
        }

        // Auto-approve if created by Admin/SuperAdmin/ITAdmin, otherwise PENDING_APPROVAL
        const initialStatus = (req.user.role === 'ADMIN' || req.user.role === 'SUPER_ADMIN' || req.user.role === 'IT_ADMIN') ? 'APPROVED' : 'PENDING_APPROVAL';
        const soNumber = poNumber.replace('PO-', 'SO-');

        db.prepare(`
            INSERT INTO purchase_orders
            (id, po_number, so_number, customer_po_number, client_id, po_date, expected_delivery_date, tolerance_percent, billing_policy, status, notes, form_of_payment, category, category_color, subtotal, tax_percent, tax_amount, grand_total, downpayment_type, downpayment_value, downpayment_amount, payment_made, is_buffer_stock, created_by, approved_by, approved_at)
            VALUES (?, ?, ?, ?, ?, date('now', 'localtime'), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            poId,
            poNumber,
            soNumber,
            customer_po_number,
            client_id,
            expected_delivery_date || null,
            tolerance,
            policy,
            initialStatus,
            notes || null,
            form_of_payment || 'COD',
            finalCategory,
            finalCategoryColor,
            subtotal,
            taxRate,
            taxAmount,
            grandTotal,
            dpType ?? 'PERCENTAGE',
            dpVal ?? 0.0,
            dpAmount ?? 0.0,
            recordedPaymentMade ?? 0.0,
            isBufferStock,
            req.user.id,
            initialStatus === 'APPROVED' ? req.user.id : null,
            initialStatus === 'APPROVED' ? getManilaDateTime() : null
        );

        const insertItemStmt = db.prepare(`
            INSERT INTO purchase_order_items
            (id, po_id, product_id, item_name, target_quantity, min_allowed_quantity, max_allowed_quantity, unit_price, subtotal, delivery_date, size)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const it of processedItems) {
            insertItemStmt.run(
                it.id,
                it.poId,
                it.productId,
                it.itemName ?? null,
                it.targetQuantity ?? 0,
                it.minAllowedQuantity ?? 0,
                it.maxAllowedQuantity ?? 0,
                it.unitPrice ?? 0,
                it.subtotal ?? 0,
                it.deliveryDate || null,
                it.size || null
            );
        }

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'CREATE_PO',
            entityType: 'PURCHASE_ORDER',
            entityId: poNumber,
            details: {
                poId,
                poNumber,
                clientId: client_id,
                grandTotal,
                tolerance,
                policy
            }
        });

        return { poId, poNumber, grandTotal, status: initialStatus };
    });

    try {
        const result = createOrderTx();
        const createdPO = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(result.poId);
        const orderItems = db.prepare(`
            SELECT poi.*, 
                   COALESCE(poi.item_name, p.name) as product_name, 
                   p.sku, p.unit, COALESCE(NULLIF(poi.size, ''), p.size, '') as size, p.category
            FROM purchase_order_items poi
            LEFT JOIN products p ON poi.product_id = p.id
            WHERE poi.po_id = ?
        `).all(result.poId);
        const totalTargetQty = orderItems.reduce((acc, it) => acc + (it.target_quantity || 0), 0);
        return res.status(201).json({ success: true, data: { ...createdPO, items: orderItems, total_target_quantity: totalTargetQty } });
    } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
    }
});

/**
 * PUT /api/orders/:id
 * Edit Purchase Order before entering Job Order (JO)
 */
router.put('/:id', authenticateToken, enforceClientIsolation, (req, res) => {
    const { id } = req.params;
    let { po_date, expected_delivery_date, tolerance_percent, billing_policy, notes, form_of_payment, items, tax_percent, category, category_color, is_buffer_stock, payment_made, is_revisioned, revision_notes, downpayment_type, downpayment_value, downpayment_amount } = req.body;
    if (form_of_payment === undefined && req.body.terms !== undefined) {
        form_of_payment = req.body.terms;
    }

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (req.user.role === 'CLIENT' || req.user.role === 'VYUCEUTICAL_OPERATOR') {
        const userClientId = req.clientId || req.user.client_id;
        if (userClientId && po.client_id !== userClientId) {
            return res.status(403).json({ success: false, error: 'Access denied. You can only update orders for your assigned client account.', code: 'FORBIDDEN' });
        }
        if (req.user.role === 'CLIENT' && po.status !== 'PENDING_APPROVAL' && po.status !== 'DRAFT') {
            return res.status(400).json({ success: false, error: 'Clients can only edit pending orders.' });
        }
    } else {
        const allowedStaffRoles = ['ADMIN', 'SUPER_ADMIN', 'IT_ADMIN', 'ACCOUNTING'];
        if (!allowedStaffRoles.includes(req.user.role)) {
            return res.status(403).json({ success: false, error: 'Access denied. You do not have permission to update purchase orders.', code: 'FORBIDDEN' });
        }
    }



    if (po.status === 'COMPLETED' || po.status === 'CANCELLED' || po.status === 'VOIDED') {
        return res.status(400).json({
            success: false,
            error: `Cannot update Purchase Order with status "${po.status}".`
        });
    }

    // Check if order has already been delivered or dispatched on active Delivery Receipts
    const activeDrCheck = db.prepare("SELECT COUNT(*) as count FROM delivery_receipts WHERE po_id = ? AND status NOT IN ('CANCELLED')").get(id);
    if (activeDrCheck && activeDrCheck.count > 0) {
        return res.status(400).json({
            success: false,
            error: 'Cannot update Purchase Order: Delivery Receipts have already been generated or dispatched for this order.'
        });
    }

    const tolerance = (tolerance_percent !== undefined && tolerance_percent !== null && !isNaN(parseFloat(tolerance_percent)))
        ? parseFloat(tolerance_percent)
        : (po.tolerance_percent !== null ? po.tolerance_percent : 10.0);
    const policy = billing_policy || po.billing_policy || 'ACTUAL_DELIVERY';
    const taxRate = (tax_percent !== undefined && tax_percent !== null && !isNaN(parseFloat(tax_percent)))
        ? parseFloat(tax_percent)
        : (po.tax_percent !== null ? po.tax_percent : 0.0);

    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(po.client_id);
    const isVyuceutical = client && (client.is_vyuceutical_ops === 1 || (client.company_name && client.company_name.toLowerCase().includes('vyuceutical')));

    const updateOrderTx = db.transaction(() => {
        let subtotal = 0.0;
        const processedItems = [];

        if (items && Array.isArray(items) && items.length > 0) {
            for (const item of items) {
                const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
                if (!product) {
                    throw new Error(`Invalid product ID: ${item.product_id}`);
                }

                const targetQty = parseInt(item.target_quantity);
                if (isNaN(targetQty) || targetQty <= 0) {
                    throw new Error('Target quantity must be greater than 0.');
                }

                // Resolve client-specific assignment and price
                const assignment = db.prepare('SELECT custom_price, custom_name, is_active FROM client_product_prices WHERE client_id = ? AND product_id = ?').get(po.client_id, item.product_id);
                const hasAssigned = db.prepare('SELECT COUNT(*) as cnt FROM client_product_prices WHERE client_id = ? AND is_active = 1').get(po.client_id)?.cnt > 0;
                if (hasAssigned && req.user.role === 'CLIENT' && (!assignment || assignment.is_active !== 1)) {
                    throw new Error(`Product "${product.name}" (${product.sku}) is not assigned to your client account.`);
                }

                const isStaff = ['ADMIN', 'SUPER_ADMIN', 'IT_ADMIN', 'ACCOUNTING'].includes(req.user.role);
                let unitPrice;
                if (isStaff && item.unit_price !== undefined && item.unit_price !== null && !isNaN(parseFloat(item.unit_price))) {
                    unitPrice = Math.max(0, Math.round(parseFloat(item.unit_price) * 100) / 100);
                    if (item.save_custom_price !== false) {
                        const existingCpp = db.prepare('SELECT id FROM client_product_prices WHERE client_id = ? AND product_id = ?').get(po.client_id, product.id);
                        if (existingCpp) {
                            db.prepare(`
                                UPDATE client_product_prices 
                                SET custom_price = ?, is_active = 1, updated_at = datetime('now', 'localtime') 
                                WHERE id = ?
                            `).run(unitPrice, existingCpp.id);
                        } else {
                            db.prepare(`
                                INSERT INTO client_product_prices 
                                (id, client_id, product_id, custom_price, is_active) 
                                VALUES (?, ?, ?, ?, 1)
                            `).run(uuidv4(), po.client_id, product.id, unitPrice);
                        }
                    }
                } else {
                    const expectedClientPrice = (assignment && assignment.custom_price !== null && assignment.custom_price !== undefined) ? assignment.custom_price : product.default_price;
                    unitPrice = Math.round((Number(expectedClientPrice) || 0) * 100) / 100;
                }

                const lineSubtotal = Math.round(targetQty * unitPrice * 100) / 100;
                subtotal += lineSubtotal;

                const minQty = Math.floor(targetQty * (1 - tolerance / 100));
                const maxQty = Math.ceil(targetQty * (1 + tolerance / 100));

                let finalItemName = (item.item_name && item.item_name.trim()) ? item.item_name.trim() : product.name;
                const itemDeliveryDate = (item.delivery_date !== undefined && item.delivery_date !== null && String(item.delivery_date).trim() !== '')
                    ? String(item.delivery_date).trim()
                    : ((item.expected_delivery_date !== undefined && item.expected_delivery_date !== null && String(item.expected_delivery_date).trim() !== '') ? String(item.expected_delivery_date).trim() : null);
                const itemSize = (item.size !== undefined && item.size !== null && String(item.size).trim() !== '')
                    ? String(item.size).trim()
                    : ((item.net_content !== undefined && item.net_content !== null && String(item.net_content).trim() !== '')
                        ? String(item.net_content).trim()
                        : (product.size || null));

                processedItems.push({
                    id: uuidv4(),
                    poId: id,
                    productId: product.id,
                    itemName: finalItemName,
                    targetQuantity: targetQty,
                    minAllowedQuantity: minQty,
                    maxAllowedQuantity: maxQty,
                    unitPrice,
                    subtotal: lineSubtotal,
                    deliveryDate: itemDeliveryDate,
                    size: itemSize
                });
            }
        } else {
            // Keep existing items if items not supplied
            const existingItems = db.prepare('SELECT * FROM purchase_order_items WHERE po_id = ?').all(id);
            for (const it of existingItems) {
                subtotal += it.subtotal;
                processedItems.push(it);
            }
        }

        const taxAmount = Math.round(((subtotal * taxRate) / 100) * 100) / 100;
        const grandTotal = Math.round((subtotal + taxAmount) * 100) / 100;

        // If items were updated, delete old items and insert processed items
        if (items && Array.isArray(items) && items.length > 0) {
            db.prepare('DELETE FROM purchase_order_items WHERE po_id = ?').run(id);

            const insertItemStmt = db.prepare(`
                INSERT INTO purchase_order_items
                (id, po_id, product_id, item_name, target_quantity, min_allowed_quantity, max_allowed_quantity, unit_price, subtotal, delivery_date, size)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            // Synchronize existing Job Orders for items in this PO (supporting multiple occurrences of same product)
            const syncedJoIds = new Set();
            for (const it of processedItems) {
                const itDelDate = (it.deliveryDate !== undefined && it.deliveryDate !== null)
                    ? it.deliveryDate
                    : ((it.delivery_date !== undefined && it.delivery_date !== null) ? it.delivery_date : null);
                const itSize = (it.size !== undefined && it.size !== null)
                    ? it.size
                    : ((it.net_content !== undefined && it.net_content !== null) ? it.net_content : null);
                const itTargetQty = (it.targetQuantity !== undefined && it.targetQuantity !== null)
                    ? it.targetQuantity
                    : ((it.target_quantity !== undefined && it.target_quantity !== null) ? it.target_quantity : 0);
                const itMinQty = (it.minAllowedQuantity !== undefined && it.minAllowedQuantity !== null)
                    ? it.minAllowedQuantity
                    : ((it.min_allowed_quantity !== undefined && it.min_allowed_quantity !== null) ? it.min_allowed_quantity : 0);
                const itMaxQty = (it.maxAllowedQuantity !== undefined && it.maxAllowedQuantity !== null)
                    ? it.maxAllowedQuantity
                    : ((it.max_allowed_quantity !== undefined && it.max_allowed_quantity !== null) ? it.max_allowed_quantity : 0);
                const itUnitPrice = (it.unitPrice !== undefined && it.unitPrice !== null)
                    ? it.unitPrice
                    : ((it.unit_price !== undefined && it.unit_price !== null) ? it.unit_price : 0);
                const itName = (it.itemName !== undefined && it.itemName !== null)
                    ? it.itemName
                    : ((it.item_name !== undefined && it.item_name !== null) ? it.item_name : null);
                const itSubtotal = (it.subtotal !== undefined && it.subtotal !== null)
                    ? it.subtotal
                    : Math.round(itTargetQty * itUnitPrice * 100) / 100;

                insertItemStmt.run(
                    it.id ?? uuidv4(),
                    it.poId ?? it.po_id ?? id,
                    it.productId ?? it.product_id,
                    itName,
                    itTargetQty,
                    itMinQty,
                    itMaxQty,
                    itUnitPrice,
                    itSubtotal,
                    itDelDate,
                    itSize
                );

                const availableJOs = db.prepare('SELECT id FROM job_orders WHERE po_id = ? AND product_id = ? ORDER BY created_at ASC').all(id, it.productId ?? it.product_id);
                const targetJO = availableJOs.find(j => !syncedJoIds.has(j.id));
                if (targetJO) {
                    syncedJoIds.add(targetJO.id);
                    db.prepare(`
                        UPDATE job_orders
                        SET target_quantity = ?,
                            scheduled_end_date = COALESCE(?, scheduled_end_date),
                            updated_at = datetime('now', 'localtime')
                        WHERE id = ?
                    `).run(itTargetQty, itDelDate, targetJO.id);

                    // Sync target_quantity on active production batches
                    db.prepare(`
                        UPDATE production_batches
                        SET target_quantity = ?, updated_at = datetime('now', 'localtime')
                        WHERE jo_id = ? AND status IN ('PLANNED', 'MIXING')
                    `).run(itTargetQty, targetJO.id);
                }
            }

            // Clean up any job orders for products that were removed from the PO during update (if no DRs exist)
            const updatedProductIds = processedItems.map(p => p.productId ?? p.product_id).filter(Boolean);
            if (updatedProductIds.length > 0) {
                const orphanedJOs = db.prepare(`
                    SELECT id FROM job_orders 
                    WHERE po_id = ? AND product_id NOT IN (${updatedProductIds.map(() => '?').join(',')})
                `).all(id, ...updatedProductIds);

                for (const ojo of orphanedJOs) {
                    const batches = db.prepare('SELECT id FROM production_batches WHERE jo_id = ?').all(ojo.id);
                    for (const b of batches) {
                        db.prepare('DELETE FROM batch_yields WHERE batch_id = ?').run(b.id);
                        db.prepare('DELETE FROM overrun_approvals WHERE batch_id = ?').run(b.id);
                    }
                    db.prepare('DELETE FROM production_batches WHERE jo_id = ?').run(ojo.id);
                    db.prepare('DELETE FROM job_orders WHERE id = ?').run(ojo.id);
                }
            }

        }

        let updatedCategory = po.category;
        let updatedCategoryColor = po.category_color;
        if (category !== undefined) {
            updatedCategory = category ? String(category).trim() : null;
            if (category_color) {
                updatedCategoryColor = category_color;
            } else if (updatedCategory) {
                const found = db.prepare('SELECT color FROM order_categories WHERE LOWER(name) = LOWER(?)').get(updatedCategory);
                updatedCategoryColor = found ? found.color : '#8b5cf6';
            } else {
                updatedCategoryColor = null;
            }
        } else if (category_color !== undefined) {
            updatedCategoryColor = category_color;
        }

        let updatedCustomerPo = po.customer_po_number;
        if (req.body.customer_po_number !== undefined) {
            updatedCustomerPo = req.body.customer_po_number ? String(req.body.customer_po_number).trim() : null;
        } else if (req.body.client_po_number !== undefined) {
            updatedCustomerPo = req.body.client_po_number ? String(req.body.client_po_number).trim() : null;
        } else if (req.body.customer_po !== undefined) {
            updatedCustomerPo = req.body.customer_po ? String(req.body.customer_po).trim() : null;
        }

        const newIsBufferStock = is_buffer_stock !== undefined ? ((is_buffer_stock === true || is_buffer_stock === 1 || is_buffer_stock === '1' || is_buffer_stock === 'true') ? 1 : 0) : (po.is_buffer_stock || 0);

        const newDpType = (downpayment_type !== undefined)
            ? ((String(downpayment_type).toUpperCase() === 'AMOUNT') ? 'AMOUNT' : 'PERCENTAGE')
            : (po.downpayment_type || 'PERCENTAGE');

        let newDpVal;
        if (downpayment_value !== undefined && downpayment_value !== null && !isNaN(parseFloat(downpayment_value))) {
            newDpVal = Math.max(0, parseFloat(downpayment_value));
        } else if (po.downpayment_value !== undefined && po.downpayment_value !== null) {
            newDpVal = parseFloat(po.downpayment_value);
        } else {
            newDpVal = 0.0;
        }

        let newDpAmount = 0.0;
        if (newDpType === 'PERCENTAGE') {
            newDpAmount = Math.round(((grandTotal * newDpVal) / 100) * 100) / 100;
        } else {
            if (downpayment_amount !== undefined && downpayment_amount !== null && !isNaN(parseFloat(downpayment_amount))) {
                newDpAmount = Math.max(0, parseFloat(downpayment_amount));
            } else {
                newDpAmount = newDpVal;
            }
            newDpVal = newDpAmount;
        }

        const newPaymentMade = (payment_made !== undefined && payment_made !== null && !isNaN(parseFloat(payment_made)))
            ? Math.max(0, parseFloat(payment_made))
            : ((downpayment_amount !== undefined || downpayment_value !== undefined) ? newDpAmount : (po.payment_made !== undefined && po.payment_made !== null ? parseFloat(po.payment_made) : 0.0));

        let newIsRevisioned = po.is_revisioned || 0;
        let newRevisionCount = po.revision_count || 0;
        let newRevisionNotes = po.revision_notes || null;
        let newRevisionedAt = po.revisioned_at || null;

        if (is_revisioned !== undefined) {
            const isRevBool = (is_revisioned === true || is_revisioned === 1 || is_revisioned === '1' || is_revisioned === 'true');
            if (isRevBool) {
                newIsRevisioned = 1;
                newRevisionCount = (po.revision_count ? po.revision_count + 1 : 1);
                newRevisionNotes = revision_notes !== undefined ? (revision_notes ? String(revision_notes).trim() : null) : po.revision_notes;
                newRevisionedAt = new Date().toISOString();
            } else {
                newIsRevisioned = 0;
                newRevisionNotes = revision_notes !== undefined ? (revision_notes ? String(revision_notes).trim() : null) : null;
            }
        } else if (revision_notes !== undefined) {
            newRevisionNotes = revision_notes ? String(revision_notes).trim() : null;
        }

        db.prepare(`
            UPDATE purchase_orders
            SET po_date = ?,
                expected_delivery_date = ?,
                tolerance_percent = ?,
                billing_policy = ?,
                customer_po_number = ?,
                notes = ?,
                form_of_payment = ?,
                category = ?,
                category_color = ?,
                subtotal = ?,
                tax_percent = ?,
                tax_amount = ?,
                grand_total = ?,
                downpayment_type = ?,
                downpayment_value = ?,
                downpayment_amount = ?,
                is_buffer_stock = ?,
                payment_made = ?,
                is_revisioned = ?,
                revision_count = ?,
                revision_notes = ?,
                revisioned_at = ?,
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
        `).run(
            (po_date !== undefined && po_date) ? po_date : (po.po_date ?? null),
            (expected_delivery_date !== undefined ? (expected_delivery_date || null) : (po.expected_delivery_date ?? null)),
            (tolerance !== undefined && tolerance !== null) ? tolerance : (po.tolerance_percent ?? 10.0),
            (policy !== undefined && policy !== null) ? policy : (po.billing_policy ?? 'ACTUAL_DELIVERY'),
            (updatedCustomerPo !== undefined && updatedCustomerPo !== null) ? updatedCustomerPo : (po.customer_po_number ?? null),
            (notes !== undefined ? (notes || null) : (po.notes ?? null)),
            (form_of_payment !== undefined ? (form_of_payment || null) : (po.form_of_payment ?? 'COD')),
            (updatedCategory !== undefined ? (updatedCategory || null) : (po.category ?? null)),
            (updatedCategoryColor !== undefined ? (updatedCategoryColor || null) : (po.category_color ?? null)),
            (subtotal !== undefined && subtotal !== null) ? subtotal : (po.subtotal ?? 0.0),
            (taxRate !== undefined && taxRate !== null) ? taxRate : (po.tax_percent ?? 0.0),
            (taxAmount !== undefined && taxAmount !== null) ? taxAmount : (po.tax_amount ?? 0.0),
            (grandTotal !== undefined && grandTotal !== null) ? grandTotal : (po.grand_total ?? 0.0),
            newDpType ?? 'PERCENTAGE',
            newDpVal ?? 0.0,
            newDpAmount ?? 0.0,
            newIsBufferStock ?? 0,
            newPaymentMade ?? 0.0,
            newIsRevisioned ?? 0,
            newRevisionCount ?? 0,
            newRevisionNotes ?? null,
            newRevisionedAt ?? null,
            id
        );

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'UPDATE_PO',
            entityType: 'PURCHASE_ORDER',
            entityId: po.po_number,
            details: {
                poId: id,
                poNumber: po.po_number,
                clientId: po.client_id,
                formOfPayment: form_of_payment,
                grandTotal,
                tolerance,
                policy,
                itemCount: processedItems.length,
                isRevisioned: newIsRevisioned,
                revisionCount: newRevisionCount,
                revisionNotes: newRevisionNotes
            }
        });

        return { poId: id, poNumber: po.po_number, grandTotal };
    });

    try {
        const result = updateOrderTx();
        const updatedPO = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
        const orderItems = db.prepare(`
            SELECT poi.*, 
                   COALESCE(poi.item_name, p.name) as product_name, 
                   p.sku, p.unit, COALESCE(NULLIF(poi.size, ''), p.size, '') as size, p.category
            FROM purchase_order_items poi
            LEFT JOIN products p ON poi.product_id = p.id
            WHERE poi.po_id = ?
        `).all(id);
        const totalTargetQty = orderItems.reduce((acc, it) => acc + (it.target_quantity || 0), 0);

        const canSeePrices = canViewOrderPrices(req.user.role);
        if (!canSeePrices) {
            updatedPO.subtotal = null;
            updatedPO.tax_percent = null;
            updatedPO.tax_amount = null;
            updatedPO.grand_total = null;
            for (const it of orderItems) {
                it.unit_price = null;
                it.subtotal = null;
            }
        }

        return res.json({
            success: true,
            message: `Purchase Order ${po.po_number} updated successfully.`,
            data: { ...updatedPO, items: orderItems, total_target_quantity: totalTargetQty }
        });
    } catch (err) {
        console.error(`[PUT /api/orders/:id] Error updating PO ${id}:`, err);
        return res.status(400).json({ success: false, error: err.message });
    }

});

/**
 * POST /api/orders/:id/approve
 * Admin approves pending PO
 */
router.post('/:id/approve', authenticateToken, requireRoles('ADMIN'), (req, res) => {
    const { id } = req.params;

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (po.status !== 'PENDING_APPROVAL' && po.status !== 'DRAFT') {
        return res.status(400).json({ success: false, error: `Cannot approve order with status "${po.status}".` });
    }

    db.prepare(`
        UPDATE purchase_orders
        SET status = 'APPROVED', approved_by = ?, approved_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
        WHERE id = ?
    `).run(req.user.id, id);

    logAudit({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'APPROVE_PO',
        entityType: 'PURCHASE_ORDER',
        entityId: po.po_number,
        details: { poId: id, approvedBy: req.user.name }
    });

    const updated = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    return res.json({ success: true, message: 'Purchase Order approved successfully.', data: updated });
});

/**
 * POST /api/orders/:id/accounting-confirm
 * Accounting Department confirms the order (credit, pricing & payments check)
 */
router.post('/:id/accounting-confirm', authenticateToken, requireRoles('ACCOUNTING', 'ADMIN', 'IT_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const { id } = req.params;
    const body = req.body || {};
    const paymentTerm = (body.form_of_payment !== undefined && body.form_of_payment !== null && String(body.form_of_payment).trim() !== '')
        ? String(body.form_of_payment).trim()
        : (body.terms !== undefined && body.terms !== null && String(body.terms).trim() !== '')
            ? String(body.terms).trim()
            : null;

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (po.status === 'CANCELLED' || po.status === 'VOIDED') {
        return res.status(400).json({ success: false, error: `Cannot confirm an order with status "${po.status}".` });
    }

    if (paymentTerm) {
        db.prepare(`
            UPDATE purchase_orders
            SET accounting_confirmed = 1,
                accounting_confirmed_at = datetime('now', 'localtime'),
                accounting_confirmed_by = ?,
                form_of_payment = ?,
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
        `).run(req.user.id, paymentTerm, id);
    } else {
        db.prepare(`
            UPDATE purchase_orders
            SET accounting_confirmed = 1,
                accounting_confirmed_at = datetime('now', 'localtime'),
                accounting_confirmed_by = ?,
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
        `).run(req.user.id, id);
    }

    logAudit({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'ACCOUNTING_CONFIRM_PO',
        entityType: 'PURCHASE_ORDER',
        entityId: po.po_number,
        details: {
            poId: id,
            confirmedBy: req.user.name,
            confirmedRole: req.user.role,
            form_of_payment: paymentTerm || po.form_of_payment
        }
    });

    // Automatically convert product order to raw materials using formulations
    let conversionSummary = null;
    try {
        const { convertOrderToRawMaterials } = require('../services/formulationService');
        conversionSummary = convertOrderToRawMaterials(db, id, req.user.id);
        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'CONVERT_PO_FORMULATION_MATERIALS',
            entityType: 'PURCHASE_ORDER',
            entityId: po.po_number,
            details: {
                poId: id,
                rawMaterialItems: conversionSummary.totalRawMaterialItems,
                uniqueMaterials: conversionSummary.totalUniqueRawMaterials
            }
        });
    } catch (convErr) {
        console.warn('Auto formulation conversion note:', convErr.message);
    }

    const updated = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    return res.json({ 
        success: true, 
        message: `Purchase Order ${po.po_number} successfully confirmed by Accounting Department and converted to raw materials using product formulations.`, 
        data: updated,
        materialsConverted: !!conversionSummary,
        rawMaterialsSummary: conversionSummary ? {
            totalItems: conversionSummary.totalRawMaterialItems,
            uniqueMaterials: conversionSummary.totalUniqueRawMaterials
        } : null
    });
});

/**
 * POST /api/orders/:id/inventory-confirm
 * Inventory confirms sufficient raw materials for product production.
 * Crucial rule: Inventory confirms AFTER Accounting Department has confirmed.
 */
router.post('/:id/inventory-confirm', authenticateToken, requireRoles('INVENTORY', 'ADMIN', 'IT_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const { id } = req.params;

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (po.status === 'CANCELLED' || po.status === 'VOIDED') {
        return res.status(400).json({ success: false, error: `Cannot confirm an order with status "${po.status}".` });
    }

    const isExecAdmin = ['ADMIN', 'SUPER_ADMIN', 'IT_ADMIN'].includes(req.user.role);
    if (po.accounting_confirmed !== 1 && !isExecAdmin) {
        return res.status(400).json({ 
            success: false, 
            error: 'ACCOUNTING_CONFIRMATION_REQUIRED',
            message: 'Cannot confirm raw materials: This order must first be confirmed by the Accounting Department.' 
        });
    }

    // Auto-approve PO if currently PENDING_APPROVAL or DRAFT
    const shouldApprove = po.status === 'PENDING_APPROVAL' || po.status === 'DRAFT';
    const newStatus = shouldApprove ? 'APPROVED' : po.status;

    db.prepare(`
        UPDATE purchase_orders
        SET inventory_confirmed = 1,
            inventory_confirmed_at = datetime('now', 'localtime'),
            inventory_confirmed_by = ?,
            raw_materials_status = 'SUFFICIENT',
            status = ?,
            approved_by = COALESCE(approved_by, ?),
            approved_at = COALESCE(approved_at, datetime('now', 'localtime')),
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
    `).run(req.user.id, newStatus, req.user.id, id);

    logAudit({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'INVENTORY_CONFIRM_PO',
        entityType: 'PURCHASE_ORDER',
        entityId: po.po_number,
        details: { poId: id, confirmedBy: req.user.name, rawMaterialsStatus: 'SUFFICIENT', newStatus }
    });

    const updated = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    return res.json({ 
        success: true, 
        message: `Raw materials confirmed for ${po.po_number}. Order is ready for production.`, 
        data: updated 
    });
});

/**
 * POST /api/orders/:id/request-supplies
 * Inventory submits supply request to Purchasing Department for missing raw materials
 */
router.post('/:id/request-supplies', authenticateToken, requireRoles('INVENTORY', 'PURCHASING', 'ADMIN', 'IT_ADMIN', 'SUPER_ADMIN'), (req, res) => {
    const { id } = req.params;
    const { materials_needed, urgency, target_date, notes, affected_products, bom_items } = req.body || {};

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    const parsedBomItems = Array.isArray(bom_items)
        ? bom_items.filter(it => it && (it.material_name || it.material_code) && Number(it.requested_qty) > 0)
        : [];

    let finalMaterialsNeeded = (materials_needed || '').trim();
    if (!finalMaterialsNeeded && parsedBomItems.length > 0) {
        finalMaterialsNeeded = parsedBomItems.map(it => {
            const codePart = it.material_code && it.material_code !== 'None' ? `[${it.material_code}] ` : '';
            const supPart = it.supplier && it.supplier !== 'None' ? ` (Supplier: ${it.supplier})` : '';
            return `• ${codePart}${it.material_name || 'Raw Material'}: ${it.requested_qty} ${it.unit || 'kg'}${supPart}`;
        }).join('\n');
    }

    if (!finalMaterialsNeeded) {
        return res.status(400).json({ success: false, error: 'Please select Bill of Materials (BOM) items or describe the raw materials needed.' });
    }

    const reqId = uuidv4();
    const formattedNotes = [
        affected_products ? `Affected Products: ${affected_products}` : null,
        notes ? `Notes: ${notes}` : null
    ].filter(Boolean).join('\n');
    const bomJson = parsedBomItems.length > 0 ? JSON.stringify(parsedBomItems) : null;

    db.prepare(`
        INSERT INTO supply_requests
        (id, po_id, requested_by, department, materials_needed, urgency, target_date, notes, bom_items, status, created_at, updated_at)
        VALUES (?, ?, ?, 'Purchasing Department', ?, ?, ?, ?, ?, 'SUBMITTED', datetime('now', 'localtime'), datetime('now', 'localtime'))
    `).run(
        reqId,
        id,
        req.user.id,
        finalMaterialsNeeded,
        urgency || 'NORMAL',
        target_date || null,
        formattedNotes || null,
        bomJson
    );

    // Update PO raw materials status
    db.prepare(`
        UPDATE purchase_orders
        SET raw_materials_status = 'SUPPLIES_REQUESTED',
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
    `).run(id);

    logAudit({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'CREATE_SUPPLY_REQUEST',
        entityType: 'PURCHASE_ORDER',
        entityId: po.po_number,
        details: { poId: id, requestId: reqId, materials: finalMaterialsNeeded, bomCount: parsedBomItems.length, urgency }
    });

    const createdReq = db.prepare('SELECT * FROM supply_requests WHERE id = ?').get(reqId);
    return res.status(201).json({ 
        success: true, 
        message: 'Requisition for supplies submitted to Purchasing Department.', 
        data: createdReq 
    });
});

/**
 * GET /api/orders/:id/supply-requests
 * Retrieve all supply requests for a Purchase Order
 */
router.get('/:id/supply-requests', authenticateToken, (req, res) => {
    const { id } = req.params;
    const requests = db.prepare(`
        SELECT sr.*, u.name as requested_by_name, u.email as requested_by_email
        FROM supply_requests sr
        JOIN users u ON sr.requested_by = u.id
        WHERE sr.po_id = ?
        ORDER BY sr.created_at DESC
    `).all(id);

    return res.json({ success: true, data: requests });
});

/**
 * POST /api/orders/:id/void
 * Void a Purchase Order
 */
router.post('/:id/void', authenticateToken, (req, res) => {
    const { id } = req.params;
    const { reason } = req.body || {};

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (req.user.role === 'CLIENT') {
        if (po.client_id !== req.clientId) {
            return res.status(403).json({ success: false, error: 'Access denied.', code: 'FORBIDDEN' });
        }
        if (po.status !== 'PENDING_APPROVAL' && po.status !== 'DRAFT') {
            return res.status(400).json({ 
                success: false, 
                error: 'Clients can only void pending orders before they are approved.' 
            });
        }
    } else if (req.user.role !== 'ADMIN' && req.user.role !== 'SUPER_ADMIN' && req.user.role !== 'IT_ADMIN') {
        return res.status(403).json({ success: false, error: 'Access denied.', code: 'FORBIDDEN' });
    }

    if (po.status === 'VOIDED') {
        return res.status(400).json({ success: false, error: 'This Purchase Order is already voided.' });
    }

    if (po.status === 'COMPLETED') {
        return res.status(400).json({ 
            success: false, 
            error: 'Cannot void a completed Purchase Order with fulfilled deliveries.' 
        });
    }

    // Check if active Delivery Receipts exist
    const activeDeliveries = db.prepare(`
        SELECT COUNT(*) as count 
        FROM delivery_receipts 
        WHERE po_id = ? AND status NOT IN ('CANCELLED', 'REJECTED')
    `).get(id);

    if (activeDeliveries && activeDeliveries.count > 0) {
        return res.status(400).json({
            success: false,
            error: `Cannot void Purchase Order ${po.po_number}: It has ${activeDeliveries.count} active Delivery Receipt(s). Please cancel or reject the deliveries first.`
        });
    }

    // Check if active Sales Invoices exist
    const activeInvoices = db.prepare(`
        SELECT COUNT(*) as count 
        FROM sales_invoices 
        WHERE po_id = ? AND status != 'CANCELLED'
    `).get(id);

    if (activeInvoices && activeInvoices.count > 0) {
        return res.status(400).json({
            success: false,
            error: `Cannot void Purchase Order ${po.po_number}: It has ${activeInvoices.count} active Sales Invoice(s).`
        });
    }

    const voidOrderTx = db.transaction(() => {
        const voidStamp = `[VOIDED on ${getManilaDate()}${reason ? ': ' + reason.trim() : ''}]`;
        const updatedNotes = po.notes ? (po.notes + ' ' + voidStamp) : voidStamp;

        // Release the PO number so voids do not consume or block sequence numbering
        let newPoNumber = po.po_number;
        if (!newPoNumber.startsWith('VOID-')) {
            newPoNumber = 'VOID-' + po.po_number;
            const existingVoid = db.prepare('SELECT id FROM purchase_orders WHERE po_number = ?').get(newPoNumber);
            if (existingVoid) {
                newPoNumber = 'VOID-' + po.po_number + '-' + id.slice(0, 6);
            }
        }

        db.prepare(`
            UPDATE purchase_orders
            SET status = 'VOIDED',
                po_number = ?,
                notes = ?,
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
        `).run(newPoNumber, updatedNotes, id);

        // Cancel any linked non-completed Job Orders
        db.prepare(`
            UPDATE job_orders
            SET status = 'CANCELLED',
                notes = COALESCE(notes, '') || ' [Cancelled due to PO Void]'
            WHERE po_id = ? AND status != 'CANCELLED' AND status != 'COMPLETED'
        `).run(id);

        // Synchronize document_sequences so last_sequence reflects the highest active (non-voided) PO
        const year = getManilaYear();
        const activeRows = db.prepare(`
            SELECT po_number FROM purchase_orders 
            WHERE status != 'VOIDED' AND po_number LIKE ?
        `).all(`PO-${year}-%`);
        
        let maxSeq = 0;
        for (const row of activeRows) {
            const parts = row.po_number.split('-');
            if (parts.length === 3) {
                const seq = parseInt(parts[2], 10);
                if (!isNaN(seq) && seq > maxSeq) {
                    maxSeq = seq;
                }
            }
        }
        
        const existingSeq = db.prepare('SELECT doc_type FROM document_sequences WHERE doc_type = ?').get('PO');
        if (existingSeq) {
            db.prepare('UPDATE document_sequences SET current_year = ?, last_sequence = ? WHERE doc_type = ?').run(year, maxSeq, 'PO');
        } else {
            db.prepare('INSERT INTO document_sequences (doc_type, current_year, last_sequence) VALUES (?, ?, ?)').run('PO', year, maxSeq);
        }

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'VOID_PO',
            entityType: 'PURCHASE_ORDER',
            entityId: po.po_number,
            details: {
                poId: id,
                poNumber: po.po_number,
                previousStatus: po.status,
                voidedBy: req.user.name,
                reason: reason || 'User voided order'
            }
        });

        return db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    });

    try {
        const updated = voidOrderTx();
        return res.json({
            success: true,
            message: `Purchase Order ${po.po_number} has been voided successfully.`,
            data: updated
        });
    } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
    }
});

// DELETE /api/orders/:id - Permanently delete a voided (or draft/cancelled) order
router.delete('/:id', authenticateToken, (req, res) => {
    const { id } = req.params;

    if (req.user.role !== 'ADMIN' && req.user.role !== 'SUPER_ADMIN' && req.user.role !== 'IT_ADMIN') {
        return res.status(403).json({ success: false, error: 'Access denied.', code: 'FORBIDDEN' });
    }

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    // Allow deleting VOIDED, DRAFT, or CANCELLED orders
    if (po.status !== 'VOIDED' && po.status !== 'DRAFT' && po.status !== 'CANCELLED') {
        return res.status(400).json({
            success: false,
            error: `Cannot permanently delete order in '${po.status}' status. Please VOID the order first.`
        });
    }

    const deleteOrderTx = db.transaction(() => {
        // Find linked Job Orders
        const jos = db.prepare('SELECT id FROM job_orders WHERE po_id = ?').all(id);
        const joIds = jos.map(j => j.id);

        // Find linked Delivery Receipts
        const drs = db.prepare('SELECT id FROM delivery_receipts WHERE po_id = ?').all(id);
        const drIds = drs.map(d => d.id);

        // Find linked Sales Invoices
        const sis = db.prepare('SELECT id FROM sales_invoices WHERE po_id = ?').all(id);
        const siIds = sis.map(s => s.id);

        // 1. Delete payments
        if (siIds.length > 0) {
            db.prepare(`DELETE FROM payments WHERE invoice_id IN (${siIds.map(() => '?').join(',')})`).run(...siIds);
        }

        // 2. Delete sales invoices
        if (siIds.length > 0) {
            try {
                db.prepare(`DELETE FROM sales_invoice_items WHERE invoice_id IN (${siIds.map(() => '?').join(',')})`).run(...siIds);
            } catch (e) {}
            db.prepare(`DELETE FROM sales_invoices WHERE id IN (${siIds.map(() => '?').join(',')})`).run(...siIds);
        }

        // 3. Delete delivery receipts
        if (drIds.length > 0) {
            try {
                db.prepare(`DELETE FROM delivery_acceptances WHERE delivery_id IN (${drIds.map(() => '?').join(',')})`).run(...drIds);
            } catch (e) {}
            try {
                db.prepare(`DELETE FROM delivery_receipt_items WHERE dr_id IN (${drIds.map(() => '?').join(',')})`).run(...drIds);
            } catch (e) {}
            db.prepare(`DELETE FROM delivery_receipts WHERE id IN (${drIds.map(() => '?').join(',')})`).run(...drIds);
        }

        // 4. Delete production batches
        if (joIds.length > 0) {
            db.prepare(`DELETE FROM production_batches WHERE jo_id IN (${joIds.map(() => '?').join(',')})`).run(...joIds);
        }

        // 5. Delete job orders
        if (joIds.length > 0) {
            db.prepare(`DELETE FROM job_orders WHERE id IN (${joIds.map(() => '?').join(',')})`).run(...joIds);
        }

        // 6. Delete PO items
        db.prepare('DELETE FROM purchase_order_items WHERE po_id = ?').run(id);

        // 7. Delete PO
        db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(id);

        // Synchronize sequence numbers
        const year = getManilaYear();
        const activeRows = db.prepare(`
            SELECT po_number FROM purchase_orders 
            WHERE status != 'VOIDED' AND po_number LIKE ?
        `).all(`PO-${year}-%`);
        
        let maxSeq = 0;
        for (const row of activeRows) {
            const parts = row.po_number.split('-');
            if (parts.length === 3) {
                const seq = parseInt(parts[2], 10);
                if (!isNaN(seq) && seq > maxSeq) {
                    maxSeq = seq;
                }
            }
        }
        
        const existingSeq = db.prepare('SELECT doc_type FROM document_sequences WHERE doc_type = ?').get('PO');
        if (existingSeq) {
            db.prepare('UPDATE document_sequences SET current_year = ?, last_sequence = ? WHERE doc_type = ?').run(year, maxSeq, 'PO');
        }

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'DELETE_PO_PERMANENT',
            entityType: 'PURCHASE_ORDER',
            entityId: po.po_number,
            details: {
                poId: id,
                poNumber: po.po_number,
                deletedBy: req.user.name
            }
        });
    });

    try {
        deleteOrderTx();
        return res.json({
            success: true,
            message: `Purchase Order ${po.po_number} has been permanently deleted.`
        });
    } catch (err) {
        console.error('Error permanently deleting PO:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * PUT / PATCH /api/orders/:id/production-priority
 * Allows Production Supervisor, Executives, and Admins to assign queue priority,
 * rank order ("which goes first"), and "Active Today in Factory" status.
 */
const updateProductionPriorityHandler = (req, res) => {
    const { id } = req.params;
    const allowedRoles = ['PRODUCTION', 'SUPER_ADMIN', 'ADMIN', 'CEO', 'COO', 'IT_ADMIN'];
    if (!allowedRoles.includes(req.user.role)) {
        return res.status(403).json({ success: false, error: 'Only Production Supervisor or Executives can manage factory floor priority.' });
    }

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Sales Order / Purchase Order not found.' });
    }

    const {
        priority_status,
        priority_order,
        is_active_today,
        production_notes,
        move_direction,
        reminder_at,
        auto_priority_target,
        auto_active_today,
        reminder_note,
        clear_reminder,
        reminder_dismissed
    } = req.body || {};

    const validPriorities = ['RUSH', 'PRIORITIZED', 'NORMAL', 'ON_HOLD'];
    let newPriorityStatus = po.priority_status || 'NORMAL';
    if (priority_status && validPriorities.includes(String(priority_status).toUpperCase())) {
        newPriorityStatus = String(priority_status).toUpperCase();
    }

    let newPriorityOrder = po.priority_order != null ? Number(po.priority_order) : 100;
    if (priority_order !== undefined && priority_order !== null && !isNaN(Number(priority_order))) {
        newPriorityOrder = Number(priority_order);
    }

    if (move_direction === 'FIRST') {
        const minRow = db.prepare('SELECT MIN(COALESCE(priority_order, 100)) as min_ord FROM purchase_orders').get();
        newPriorityOrder = Math.max(1, (minRow && minRow.min_ord != null ? Number(minRow.min_ord) : 10) - 1);
    } else if (move_direction === 'UP') {
        newPriorityOrder = Math.max(1, newPriorityOrder - 5);
    } else if (move_direction === 'DOWN') {
        newPriorityOrder = newPriorityOrder + 5;
    }

    let newActiveToday = po.is_active_today ? 1 : 0;
    if (is_active_today !== undefined && is_active_today !== null) {
        newActiveToday = (is_active_today === true || is_active_today === 1 || is_active_today === '1' || is_active_today === 'true') ? 1 : 0;
    }

    const newProdNotes = production_notes !== undefined ? String(production_notes) : (po.production_notes || null);

    // Handle Reminder & Automatic Prioritizing fields
    let newReminderAt = po.reminder_at || null;
    let newAutoPriorityTarget = po.auto_priority_target || 'RUSH';
    let newAutoActiveToday = po.auto_active_today !== undefined && po.auto_active_today !== null ? Number(po.auto_active_today) : 1;
    let newReminderNote = po.reminder_note || null;
    let newReminderTriggered = po.reminder_triggered ? 1 : 0;
    let newReminderDismissed = po.reminder_dismissed ? 1 : 0;

    if (clear_reminder === true || clear_reminder === 1 || reminder_at === null || reminder_at === '') {
        if (clear_reminder || reminder_at !== undefined) {
            newReminderAt = null;
            newReminderNote = null;
            newReminderTriggered = 0;
            newReminderDismissed = 0;
        }
    } else if (reminder_at !== undefined) {
        newReminderAt = normalizeReminderDateTime(reminder_at);
        newReminderTriggered = 0;
        newReminderDismissed = 0;
    }

    if (auto_priority_target && ['RUSH', 'PRIORITIZED'].includes(String(auto_priority_target).toUpperCase())) {
        newAutoPriorityTarget = String(auto_priority_target).toUpperCase();
    }
    if (auto_active_today !== undefined && auto_active_today !== null) {
        newAutoActiveToday = (auto_active_today === true || auto_active_today === 1 || auto_active_today === '1' || auto_active_today === 'true') ? 1 : 0;
    }
    if (reminder_note !== undefined && !clear_reminder) {
        newReminderNote = reminder_note ? String(reminder_note).trim() : null;
    }
    if (reminder_dismissed !== undefined && reminder_dismissed !== null) {
        newReminderDismissed = (reminder_dismissed === true || reminder_dismissed === 1 || reminder_dismissed === '1' || reminder_dismissed === 'true') ? 1 : 0;
    }

    const now = getManilaDateTime();

    db.prepare(`
        UPDATE purchase_orders
        SET priority_status = ?,
            priority_order = ?,
            is_active_today = ?,
            production_notes = ?,
            reminder_at = ?,
            auto_priority_target = ?,
            auto_active_today = ?,
            reminder_note = ?,
            reminder_triggered = ?,
            reminder_dismissed = ?,
            updated_at = ?
        WHERE id = ?
    `).run(
        newPriorityStatus,
        newPriorityOrder,
        newActiveToday,
        newProdNotes,
        newReminderAt,
        newAutoPriorityTarget,
        newAutoActiveToday,
        newReminderNote,
        newReminderTriggered,
        newReminderDismissed,
        now,
        id
    );

    // Immediately evaluate due reminders in case reminder_at is already due
    evaluateOrderRemindersAndAutoPrioritize(db);

    const updated = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);

    logAudit({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'UPDATE_PRODUCTION_PRIORITY',
        entityType: 'PURCHASE_ORDER',
        entityId: po.po_number,
        details: {
            poNumber: po.po_number,
            soNumber: po.so_number,
            priority_status: updated.priority_status,
            priority_order: updated.priority_order,
            is_active_today: updated.is_active_today,
            reminder_at: updated.reminder_at,
            auto_priority_target: updated.auto_priority_target,
            reminder_note: updated.reminder_note
        },
        ipAddress: req.ip
    });

    return res.json({
        success: true,
        message: `Sales Order ${po.so_number || po.po_number} production schedule & reminder updated.`,
        data: updated
    });
};

router.put('/:id/production-priority', authenticateToken, updateProductionPriorityHandler);
router.patch('/:id/production-priority', authenticateToken, updateProductionPriorityHandler);

/**
 * POST /api/orders/:id/declare-finished
 * Declare a Sales Order / PO as fully finished and completed.
 * Enforces that all products must be fully produced and delivered before it can be closed.
 */
router.post('/:id/declare-finished', authenticateToken, requireRoles('ADMIN', 'SUPER_ADMIN', 'IT_ADMIN', 'PRODUCTION', 'WAREHOUSE'), (req, res) => {
    const { id } = req.params;
    const { force, notes } = req.body || {};

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (po.status === 'COMPLETED') {
        return res.status(400).json({ success: false, error: `Order ${po.po_number} is already marked COMPLETED.` });
    }

    if (po.status === 'CANCELLED' || po.status === 'VOIDED' || po.status === 'DRAFT') {
        return res.status(400).json({ success: false, error: `Cannot declare order in status "${po.status}" as finished.` });
    }

    // Inspect each line item
    const poItems = db.prepare(`
        SELECT poi.*, COALESCE(poi.item_name, p.name) as product_name, p.sku,
               COALESCE(poi.min_allowed_quantity, poi.target_quantity) as min_qty,
               (
                   SELECT COALESCE(SUM(di.accepted_quantity), 0)
                   FROM delivery_items di
                   JOIN delivery_receipts d ON di.dr_id = d.id
                   WHERE d.po_id = poi.po_id AND di.product_id = poi.product_id AND d.status != 'CANCELLED'
               ) as total_delivered,
               (
                   SELECT COALESCE(SUM(COALESCE(by.actual_yield, pb.actual_yield, 0)), 0)
                   FROM job_orders jo
                   JOIN production_batches pb ON pb.jo_id = jo.id AND pb.status IN ('QC_PASSED', 'APPROVED_FOR_DISPATCH', 'COMPLETED')
                   LEFT JOIN batch_yields by ON by.batch_id = pb.id
                   WHERE jo.po_id = poi.po_id AND jo.product_id = poi.product_id
               ) as total_produced
        FROM purchase_order_items poi
        LEFT JOIN products p ON poi.product_id = p.id
        WHERE poi.po_id = ?
    `).all(id);

    if (poItems.length === 0) {
        return res.status(400).json({ success: false, error: 'Order has no items.' });
    }

    // Check production completion
    const unproduced = poItems.filter(i => i.total_produced < i.min_qty);
    if (unproduced.length > 0 && !force) {
        const details = unproduced.map(u => `• ${u.product_name}: Produced ${Number(u.total_produced).toLocaleString()} of ${Number(u.target_quantity).toLocaleString()} pcs`).join('\n');
        return res.status(400).json({
            success: false,
            code: 'UNPRODUCED_ITEMS',
            error: `Cannot declare order as finished: One or more products have not been fully produced yet.\n${details}\n\nDelivering cannot stop until all products needed are produced and delivered.`,
            unproduced
        });
    }

    // Check delivery completion
    const undelivered = poItems.filter(i => i.total_delivered < i.min_qty);
    if (undelivered.length > 0 && !force) {
        const details = undelivered.map(u => `• ${u.product_name}: Delivered ${Number(u.total_delivered).toLocaleString()} of ${Number(u.target_quantity).toLocaleString()} pcs (Remaining: ${Math.max(0, u.target_quantity - u.total_delivered).toLocaleString()} pcs)`).join('\n');
        return res.status(400).json({
            success: false,
            code: 'UNDELIVERED_ITEMS',
            can_force: true,
            error: `Cannot declare order as finished: Deliveries are still ongoing.\n${details}\n\nDelivering will not stop until all required items are delivered.`,
            undelivered
        });
    }

    db.prepare(`
        UPDATE purchase_orders
        SET status = 'COMPLETED', updated_at = datetime('now', 'localtime')
        WHERE id = ?
    `).run(id);

    logAudit({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'DECLARE_ORDER_FINISHED',
        entityType: 'PURCHASE_ORDER',
        entityId: po.po_number,
        details: {
            poId: po.id,
            poNumber: po.po_number,
            soNumber: po.so_number,
            force: !!force,
            notes: notes || null
        },
        ipAddress: req.ip
    });

    return res.json({
        success: true,
        message: `Sales Order ${po.so_number || po.po_number} successfully declared finished and completed!`,
        poNumber: po.po_number
    });
});

/**
 * POST /api/orders/save-snip
 * Saves snipped / cropped image of SO or PO into designated SO or PO folder.
 * Naming convention: SOPO{number}.png / PO{number}.png (e.g. SOPO1.png / PO1.png)
 */
router.post('/save-snip', async (req, res) => {
    try {
        const { docType, poNumber, imageData, filename: customFilename } = req.body || {};
        if (!imageData) {
            return res.status(400).json({ success: false, error: 'No image data provided' });
        }

        // Determine doc type and folder
        const isSO = (docType && (
            String(docType).toUpperCase().includes('SO') || 
            String(docType).toUpperCase().includes('SALES') ||
            String(docType).toUpperCase().includes('JOB')
        ));
        const folder = isSO ? 'SO' : 'PO';

        // Format standard filename e.g. SOPO1.png / PO1.png
        let filename = (customFilename || '').trim();
        if (!filename) {
            let clean = (poNumber || '').trim();
            const matchYearSeq = clean.match(/^PO-\d{4}-(\d+)$/i);
            let numStr = '';
            if (matchYearSeq) {
                numStr = String(parseInt(matchYearSeq[1], 10));
            } else {
                const matchSeq = clean.match(/^(?:PO|SO)-?(\d+)$/i);
                if (matchSeq) {
                    numStr = String(parseInt(matchSeq[1], 10));
                } else {
                    const digitMatch = clean.match(/(\d+)/);
                    if (digitMatch) {
                        numStr = String(parseInt(digitMatch[1], 10));
                    } else {
                        numStr = clean.replace(/^(SO|PO)[-_]?/i, '') || '1';
                    }
                }
            }
            if (!numStr) numStr = '1';
            const prefix = isSO ? 'SOPO' : 'PO';
            filename = `${prefix}${numStr}.png`;
        }

        // Clean filename of unsafe characters
        filename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
        if (!filename.toLowerCase().endsWith('.png')) {
            filename += '.png';
        }

        // Decode base64 image data
        const base64Data = imageData.replace(/^data:image\/\w+;base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');

        // Target storage directories: uploads/{SO,PO}, public/uploads/{SO,PO}, public/{SO,PO}
        const fs = require('fs');
        const path = require('path');

        const targetDirs = [
            path.join(__dirname, '..', 'uploads', folder),
            path.join(__dirname, '..', 'public', 'uploads', folder),
            path.join(__dirname, '..', 'public', folder)
        ];

        targetDirs.forEach(dir => {
            if (!fs.existsSync(dir)) {
                try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
            }
            try {
                fs.writeFileSync(path.join(dir, filename), buffer);
            } catch (writeErr) {
                console.warn(`Could not write snip image to ${dir}:`, writeErr.message);
            }
        });

        const publicUrl = `/uploads/${folder}/${filename}`;
        return res.json({
            success: true,
            folder,
            filename,
            url: publicUrl,
            message: `Successfully saved snipped ${folder} image as ${filename}`
        });
    } catch (err) {
        console.error('Error saving snip image:', err);
        return res.status(500).json({ success: false, error: err.message || 'Failed to save snip image' });
    }
});

/**
 * POST /api/orders/import
 * Batch import/update purchase orders from Excel / JSON
 */
router.post('/import', authenticateToken, requireRoles('ADMIN', 'ACCOUNTING', 'SUPER_ADMIN'), (req, res) => {
    try {
        let items = req.body.orders || req.body.items || req.body;
        if (!Array.isArray(items)) {
            items = [items];
        }

        if (items.length === 0) {
            return res.status(400).json({ success: false, error: 'No orders provided for import.' });
        }

        const clients = db.prepare('SELECT id, company_name FROM clients').all();
        const clientByName = new Map();
        clients.forEach(c => clientByName.set(c.company_name.toLowerCase().trim(), c.id));

        let createdCount = 0;
        let updatedCount = 0;
        const errors = [];
        const imported = [];

        const importTx = db.transaction(() => {
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                if (!item || typeof item !== 'object') continue;

                const po_number = (item.po_number || item['PO Number'] || item['PO No'] || item['poNumber'] || '').trim();
                const id = (item.id || item['ID'] || item['Order ID'] || '').trim();

                let existing = null;
                if (id) {
                    existing = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id);
                }
                if (!existing && po_number) {
                    existing = db.prepare('SELECT * FROM purchase_orders WHERE po_number = ?').get(po_number);
                }

                const clientRaw = (item.client_name || item['Client Company'] || item['Client'] || item['Company Name'] || '').trim();
                let clientId = item.client_id || item['Client ID'];
                if (!clientId && clientRaw && clientByName.has(clientRaw.toLowerCase())) {
                    clientId = clientByName.get(clientRaw.toLowerCase());
                }

                const customer_po_number = (item.customer_po_number || item['Customer PO'] || item['Customer PO #'] || item['Customer PO Number'] || item['Client PO #'] || (existing ? existing.customer_po_number : null) || '').trim() || null;
                const po_date = (item.po_date || item['Order Date'] || item['PO Date'] || getManilaDate()).trim();
                const expected_delivery_date = (item.expected_delivery_date || item['Due Date'] || item['Delivery Date'] || po_date).trim();
                const terms = (item.terms || item['Payment Terms'] || item['Terms'] || 'COD').trim();
                const form_of_payment = item.form_of_payment || terms;
                const status = (item.status || item['Status'] || (existing ? existing.status : 'PENDING')).trim().toUpperCase();
                const notes = (item.notes || item['Notes'] || item['Description'] || (existing ? existing.notes : '')).trim();

                const subtotal = item.subtotal !== undefined ? Number(item.subtotal) : (item['Subtotal'] !== undefined ? Number(item['Subtotal']) : (existing ? existing.subtotal : 0));
                const tax_amount = item.tax_amount !== undefined ? Number(item.tax_amount) : (item['VAT'] !== undefined ? Number(item['VAT']) : (existing ? existing.tax_amount : 0));
                const discount_amount = item.discount_amount !== undefined ? Number(item.discount_amount) : (item['Discount'] !== undefined ? Number(item['Discount']) : (existing ? existing.discount_amount : 0));
                const grand_total = item.grand_total !== undefined ? Number(item.grand_total) : (item['Grand Total'] !== undefined ? Number(item['Grand Total']) : (existing ? existing.grand_total : (subtotal + tax_amount - discount_amount)));

                if (existing) {
                    // Update existing purchase order
                    db.prepare(`
                        UPDATE purchase_orders
                        SET po_date = COALESCE(?, po_date),
                            expected_delivery_date = COALESCE(?, expected_delivery_date),
                            form_of_payment = COALESCE(?, form_of_payment),
                            customer_po_number = COALESCE(?, customer_po_number),
                            status = COALESCE(?, status),
                            notes = COALESCE(?, notes),
                            subtotal = ?,
                            tax_amount = ?,
                            grand_total = ?,
                            updated_at = datetime('now', 'localtime')
                        WHERE id = ?
                    `).run(po_date, expected_delivery_date, form_of_payment, customer_po_number, status, notes, subtotal, tax_amount, grand_total, existing.id);

                    updatedCount++;
                    imported.push({ id: existing.id, po_number: existing.po_number, action: 'UPDATED' });
                } else {
                    // Create new order
                    if (!clientId) {
                        clientId = clients[0]?.id;
                    }
                    if (!clientId) {
                        errors.push({ row: i + 1, error: 'No client found to associate with purchase order.' });
                        continue;
                    }

                    const newId = id || uuidv4();
                    const finalPoNum = po_number || getNextDocumentNumber('PO');
                    const finalSoNum = finalPoNum.replace('PO-', 'SO-');

                    db.prepare(`
                        INSERT INTO purchase_orders (
                            id, client_id, po_number, so_number, customer_po_number, po_date, expected_delivery_date,
                            form_of_payment, status, notes, subtotal, tax_amount, grand_total,
                            category, category_color, created_by, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
                    `).run(
                        newId, clientId, finalPoNum, finalSoNum, customer_po_number, po_date, expected_delivery_date,
                        form_of_payment, status, notes, subtotal, tax_amount, grand_total,
                        'Perfume & Fragrance', '#8b5cf6', req.user.id
                    );

                    createdCount++;
                    imported.push({ id: newId, po_number: finalPoNum, action: 'CREATED' });
                }
            }
        });

        importTx();

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'IMPORT_PURCHASE_ORDERS',
            entityType: 'PURCHASE_ORDER',
            entityId: 'batch',
            details: { createdCount, updatedCount, errorCount: errors.length }
        });

        return res.json({
            success: true,
            message: `Successfully processed ${createdCount + updatedCount} orders (${createdCount} created, ${updatedCount} updated).`,
            createdCount,
            updatedCount,
            errorCount: errors.length,
            errors,
            data: imported
        });
    } catch (err) {
        console.error('Orders import error:', err);
        return res.status(500).json({ success: false, error: err.message || 'Failed to import orders.' });
    }
});

/**
 * GET /api/orders/:id/operator-notes
 * Retrieve all operator monitoring notes for a specific PO
 */
router.get('/:id/operator-notes', authenticateToken, (req, res) => {
    const { id } = req.params;
    const po = db.prepare('SELECT id, client_id FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }
    if (req.user.role === 'CLIENT' && po.client_id !== req.clientId) {
        return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    try {
        const notes = db.prepare(`
            SELECT * FROM po_operator_notes 
            WHERE po_id = ? 
            ORDER BY created_at ASC
        `).all(id);
        return res.json({ success: true, data: notes });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/orders/:id/operator-notes
 * Allows any factory operator or staff role to add text / remarks in PO monitoring
 */
router.post('/:id/operator-notes', authenticateToken, (req, res) => {
    const { id } = req.params;
    const { note_text } = req.body || {};
    if (!note_text || !String(note_text).trim()) {
        return res.status(400).json({ success: false, error: 'Note text cannot be empty.' });
    }

    const po = db.prepare('SELECT id, po_number, so_number, client_id FROM purchase_orders WHERE id = ?').get(id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }
    if (req.user.role === 'CLIENT' && po.client_id !== req.clientId) {
        return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const cleanText = String(note_text).trim();
    const noteId = uuidv4();
    const now = getManilaDateTime();
    const userName = req.user.name || req.user.email || 'Factory Operator';
    const userRole = req.user.role || 'OPERATOR';

    try {
        db.prepare(`
            INSERT INTO po_operator_notes (id, po_id, user_id, user_name, user_role, note_text, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(noteId, id, req.user.id, userName, userRole, cleanText, now, now);

        const newNote = db.prepare('SELECT * FROM po_operator_notes WHERE id = ?').get(noteId);

        logAudit({
            userId: req.user.id,
            userName,
            userRole,
            action: 'PO_OPERATOR_NOTE_ADDED',
            entityType: 'PURCHASE_ORDER',
            entityId: id,
            details: { po_number: po.po_number || po.so_number, note_id: noteId, note_length: cleanText.length }
        });

        return res.status(201).json({
            success: true,
            message: 'Operator note added successfully.',
            data: newNote
        });
    } catch (err) {
        console.error('Error adding operator note:', err);
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * PUT /api/orders/:id/operator-notes/:noteId
 * Allows note author or admins to update note text
 */
router.put('/:id/operator-notes/:noteId', authenticateToken, (req, res) => {
    const { id, noteId } = req.params;
    const { note_text } = req.body || {};
    if (!note_text || !String(note_text).trim()) {
        return res.status(400).json({ success: false, error: 'Note text cannot be empty.' });
    }

    const note = db.prepare('SELECT * FROM po_operator_notes WHERE id = ? AND po_id = ?').get(noteId, id);
    if (!note) {
        return res.status(404).json({ success: false, error: 'Operator note not found.' });
    }

    const isAuthor = req.user.id === note.user_id;
    const isAdmin = ['SUPER_ADMIN', 'ADMIN', 'IT_ADMIN'].includes(req.user.role);
    if (!isAuthor && !isAdmin) {
        return res.status(403).json({ success: false, error: 'You are only authorized to edit your own notes.' });
    }

    const cleanText = String(note_text).trim();
    const now = getManilaDateTime();

    try {
        db.prepare(`
            UPDATE po_operator_notes
            SET note_text = ?, updated_at = ?
            WHERE id = ?
        `).run(cleanText, now, noteId);

        const updatedNote = db.prepare('SELECT * FROM po_operator_notes WHERE id = ?').get(noteId);
        return res.json({ success: true, message: 'Operator note updated successfully.', data: updatedNote });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * DELETE /api/orders/:id/operator-notes/:noteId
 * Allows note author or admins to delete note
 */
router.delete('/:id/operator-notes/:noteId', authenticateToken, (req, res) => {
    const { id, noteId } = req.params;

    const note = db.prepare('SELECT * FROM po_operator_notes WHERE id = ? AND po_id = ?').get(noteId, id);
    if (!note) {
        return res.status(404).json({ success: false, error: 'Operator note not found.' });
    }

    const isAuthor = req.user.id === note.user_id;
    const isAdmin = ['SUPER_ADMIN', 'ADMIN', 'IT_ADMIN'].includes(req.user.role);
    if (!isAuthor && !isAdmin) {
        return res.status(403).json({ success: false, error: 'You are only authorized to delete your own notes.' });
    }

    try {
        db.prepare('DELETE FROM po_operator_notes WHERE id = ?').run(noteId);
        return res.json({ success: true, message: 'Operator note deleted successfully.' });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

router.evaluateOrderRemindersAndAutoPrioritize = evaluateOrderRemindersAndAutoPrioritize;

module.exports = router;


