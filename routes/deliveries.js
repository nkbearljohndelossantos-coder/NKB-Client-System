const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../database/db');
const { authenticateToken, requireRoles, enforceClientIsolation } = require('../middleware/auth');
const { getNextDocumentNumber } = require('../services/documentNumberService');
const { recordMovement } = require('../services/inventoryService');
const { logAudit } = require('../services/auditService');
const { getManilaDate } = require('../helpers/timezone');
const {
    sendAutomatedDispatchAlert,
    getDispatchNotificationsForDR,
    getTelegramUrl,
    generateDispatchAlertMessage,
    cleanPhoneNumber
} = require('../services/dispatchNotificationService');

/**
 * GET /api/deliveries
 */
router.get('/', authenticateToken, enforceClientIsolation, (req, res) => {
    const { poId, status, search } = req.query;

    let query = `
        SELECT dr.*, po.po_number, COALESCE(po.so_number, REPLACE(po.po_number, 'PO-', 'SO-')) as so_number, po.billing_policy, po.tolerance_percent,
               c.company_name, c.contact_person, c.phone as client_phone, c.address as client_address, c.is_vyuceutical_ops,
               (SELECT COUNT(*) FROM delivery_items WHERE dr_id = dr.id) as items_count,
               (SELECT SUM(delivered_quantity) FROM delivery_items WHERE dr_id = dr.id) as total_delivered,
               (SELECT SUM(accepted_quantity) FROM delivery_items WHERE dr_id = dr.id) as total_accepted,
               (SELECT SUM(rejected_quantity) FROM delivery_items WHERE dr_id = dr.id) as total_rejected,
               (SELECT SUM(target_quantity) FROM purchase_order_items WHERE po_id = dr.po_id) as po_total_target,
               (SELECT SUM(di2.delivered_quantity) FROM delivery_items di2 JOIN delivery_receipts dr2 ON dr2.id = di2.dr_id WHERE dr2.po_id = dr.po_id AND dr2.status != 'CANCELLED') as po_delivered_total,
               si.id as invoice_id, si.invoice_number, si.total_amount as invoice_amount, si.status as invoice_status
        FROM delivery_receipts dr
        JOIN purchase_orders po ON dr.po_id = po.id
        JOIN clients c ON dr.client_id = c.id
        LEFT JOIN sales_invoices si ON si.dr_id = dr.id
        WHERE 1=1
    `;
    const params = [];

    if (req.user.role === 'CLIENT') {
        query += ' AND dr.client_id = ?';
        params.push(req.clientId);
    }

    if (poId) {
        query += ' AND dr.po_id = ?';
        params.push(poId);
    }

    if (status) {
        query += ' AND dr.status = ?';
        params.push(status);
    }

    if (search) {
        query += ' AND (dr.dr_number LIKE ? OR po.po_number LIKE ? OR c.company_name LIKE ?)';
        const term = `%${search}%`;
        params.push(term, term, term);
    }

    query += ' ORDER BY dr.created_at DESC';
    const deliveries = db.prepare(query).all(...params);

    // Attach items with product name, SKU, batch number, delivered quantity, and PO target
    const itemsStmt = db.prepare(`
        SELECT di.*, COALESCE(poi.item_name, p.name) as product_name, p.sku, p.unit,
               b.batch_number, b.production_date, b.expiry_date,
               poi.target_quantity as po_target_quantity,
               (SELECT SUM(di2.delivered_quantity) 
                FROM delivery_items di2 
                JOIN delivery_receipts dr2 ON dr2.id = di2.dr_id 
                WHERE dr2.po_id = cur_dr.po_id AND di2.product_id = di.product_id AND dr2.status != 'CANCELLED') as cumulative_delivered_quantity
        FROM delivery_items di
        JOIN delivery_receipts cur_dr ON cur_dr.id = di.dr_id
        JOIN products p ON di.product_id = p.id
        JOIN production_batches b ON di.batch_id = b.id
        LEFT JOIN purchase_order_items poi ON poi.po_id = cur_dr.po_id AND poi.product_id = di.product_id
        WHERE di.dr_id = ?
    `);

    for (const d of deliveries) {
        d.items = itemsStmt.all(d.id);
    }

    return res.json({ success: true, data: deliveries });
});


/**
 * GET /api/deliveries/archive/summary
 * Aggregate statistics of archived Delivery Receipts (Total DRs, Total Units, Client counts)
 */
router.get('/archive/summary', authenticateToken, (req, res) => {
    try {
        const totalDRs = db.prepare('SELECT COUNT(*) as c FROM delivery_receipts_archive').get()?.c || 0;
        const totalUnits = db.prepare('SELECT SUM(total_quantity) as q FROM delivery_receipts_archive').get()?.q || 0;
        const maxDr = db.prepare('SELECT MAX(dr_number_int) as m FROM delivery_receipts_archive').get()?.m || 0;
        const minDr = db.prepare('SELECT MIN(dr_number_int) as m FROM delivery_receipts_archive WHERE dr_number_int > 0').get()?.m || 0;
        const topClients = db.prepare('SELECT bill_to, COUNT(*) as dr_count, SUM(total_quantity) as total_units FROM delivery_receipts_archive GROUP BY bill_to ORDER BY dr_count DESC LIMIT 10').all();
        const topClient = topClients.length > 0 ? topClients[0] : null;

        return res.json({
            success: true,
            data: {
                totalDRs,
                total_drs: totalDRs,
                totalUnits,
                total_units: totalUnits,
                range: `DR${maxDr} to DR${minDr}`,
                maxDr,
                minDr,
                topClients,
                top_client: topClient
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * GET /api/deliveries/archive
 * List delivery receipts archive sorted latest to oldest (DR457 to DR1)
 */
router.get('/archive', authenticateToken, (req, res) => {
    try {
        const { search, billTo, limit = 500, offset = 0 } = req.query;
        let query = 'SELECT * FROM delivery_receipts_archive WHERE 1=1';
        const params = [];

        if (search) {
            query += ' AND (dr_number LIKE ? OR po_number LIKE ? OR so_number LIKE ? OR bill_to LIKE ? OR sheet_name LIKE ? OR line_items LIKE ?)';
            const term = `%${search}%`;
            params.push(term, term, term, term, term, term);
        }

        if (billTo) {
            query += ' AND bill_to = ?';
            params.push(billTo);
        }

        query += ' ORDER BY dr_number_int DESC, delivery_date DESC, id DESC';
        query += ' LIMIT ? OFFSET ?';
        params.push(parseInt(limit, 10), parseInt(offset, 10));

        const rows = db.prepare(query).all(...params);

        // Parse line_items JSON
        const data = rows.map(r => {
            let items = [];
            try {
                items = JSON.parse(r.line_items || '[]');
            } catch (_) {}
            return {
                ...r,
                items,
                items_count: items.length
            };
        });

        const total = db.prepare('SELECT COUNT(*) as c FROM delivery_receipts_archive').get()?.c || 0;

        return res.json({
            success: true,
            total,
            count: data.length,
            data,
            drs: data
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/deliveries/archive
 * Create / Fill up a new Delivery Receipt in the Archive / Master Log
 */
router.post('/archive', authenticateToken, (req, res) => {
    try {
        const {
            dr_number,
            po_number,
            so_number,
            delivery_date,
            bill_to,
            note,
            prepared_by,
            qc_approved,
            delivered_by,
            received_by,
            items
        } = req.body;

        if (!dr_number || !dr_number.trim()) {
            return res.status(400).json({ success: false, error: 'DR Number is required (e.g. DR458).' });
        }
        if (!bill_to || !bill_to.trim()) {
            return res.status(400).json({ success: false, error: 'Bill To / Client name is required.' });
        }

        let drInt = 0;
        const match = dr_number.match(/DR\s*0*(\d+)/i);
        if (match) {
            drInt = parseInt(match[1], 10);
        } else {
            // Auto-increment highest
            const maxRow = db.prepare('SELECT MAX(dr_number_int) as m FROM delivery_receipts_archive').get();
            drInt = (maxRow?.m || 457) + 1;
        }

        const cleanItems = Array.isArray(items) ? items.filter(it => it.description && String(it.description).trim() !== '').map(it => ({
            code: String(it.code || '').trim(),
            description: String(it.description || '').trim(),
            unit: String(it.unit || 'PC').trim().toUpperCase(),
            qty: parseFloat(it.qty) || 0,
            price: it.price === '' || it.price === undefined ? 'N/A' : it.price,
            total: it.total === '' || it.total === undefined ? 'N/A' : it.total,
            remarks: String(it.remarks || '').trim()
        })) : [];

        const totalQty = cleanItems.reduce((s, it) => s + (it.qty || 0), 0);
        const id = `dr-manual-${drInt}-${Date.now()}`;
        const sheetName = `DR${drInt} ${String(cleanItems[0]?.description || bill_to).slice(0, 20)}`;

        db.prepare(`
            INSERT INTO delivery_receipts_archive (
                id, dr_number_int, dr_number, sheet_name, po_number, so_number,
                delivery_date, bill_to, total_quantity, note,
                prepared_by, qc_approved, delivered_by, received_by,
                line_items, status, source, created_at, updated_at
            ) VALUES (
                ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?,
                ?, ?, ?, ?,
                ?, 'COMPLETED', 'MANUAL_ENTRY', datetime('now', 'localtime'), datetime('now', 'localtime')
            )
        `).run(
            id,
            drInt,
            dr_number.trim(),
            sheetName,
            (po_number || '').trim(),
            (so_number || '').trim(),
            delivery_date || new Date().toISOString().slice(0, 10),
            bill_to.trim(),
            totalQty,
            (note || '').trim(),
            (prepared_by || 'Ronaldo Prudencio').trim(),
            (qc_approved || 'Quality Assurance').trim(),
            (delivered_by || "Driver's Name").trim(),
            (received_by || 'Customer').trim(),
            JSON.stringify(cleanItems)
        );

        const created = db.prepare('SELECT * FROM delivery_receipts_archive WHERE id = ?').get(id);
        created.items = cleanItems;

        return res.status(201).json({
            success: true,
            message: `Delivery Receipt ${dr_number} created successfully.`,
            data: created
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * DELETE /api/deliveries/archive/:id
 * Delete a specific record from the archive
 */
router.delete('/archive/:id', authenticateToken, (req, res) => {
    try {
        const { id } = req.params;
        const exists = db.prepare('SELECT id, dr_number FROM delivery_receipts_archive WHERE id = ?').get(id);
        if (!exists) {
            return res.status(404).json({ success: false, error: 'Archive record not found.' });
        }
        db.prepare('DELETE FROM delivery_receipts_archive WHERE id = ?').run(id);
        return res.json({ success: true, message: `Archived DR ${exists.dr_number} deleted.` });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});


/**
 * GET /api/deliveries/:id
 */
router.get('/:id', authenticateToken, enforceClientIsolation, (req, res) => {
    const { id } = req.params;

    const dr = db.prepare(`
        SELECT dr.*, po.po_number, COALESCE(po.so_number, REPLACE(po.po_number, 'PO-', 'SO-')) as so_number, po.po_date, po.billing_policy, po.tolerance_percent,
               c.company_name, c.contact_person, c.email as client_email, c.phone as client_phone, c.address as client_address, c.tin as client_tin, c.is_vyuceutical_ops,
               u.name as creator_name,
               (SELECT SUM(target_quantity) FROM purchase_order_items WHERE po_id = dr.po_id) as po_total_target,
               (SELECT SUM(di2.delivered_quantity) FROM delivery_items di2 JOIN delivery_receipts dr2 ON dr2.id = di2.dr_id WHERE dr2.po_id = dr.po_id AND dr2.status != 'CANCELLED') as po_delivered_total,
               si.id as invoice_id, si.invoice_number, si.total_amount as invoice_amount, si.status as invoice_status
        FROM delivery_receipts dr
        JOIN purchase_orders po ON dr.po_id = po.id
        JOIN clients c ON dr.client_id = c.id
        LEFT JOIN users u ON dr.created_by = u.id
        LEFT JOIN sales_invoices si ON si.dr_id = dr.id
        WHERE dr.id = ?
    `).get(id);

    if (!dr) {
        // Fallback: Check in delivery_receipts_archive
        const archiveRow = db.prepare('SELECT * FROM delivery_receipts_archive WHERE id = ? OR dr_number = ?').get(id, id);
        if (archiveRow) {
            let parsedItems = [];
            try {
                parsedItems = JSON.parse(archiveRow.line_items || '[]');
            } catch (_) {}

            const formattedItems = parsedItems.map((it, idx) => ({
                id: `arch-item-${idx}`,
                dr_id: archiveRow.id,
                batch_number: it.code || 'N/A',
                sku: it.code || 'N/A',
                product_name: it.description || 'Product',
                unit: it.unit || 'PC',
                delivered_quantity: it.qty || 0,
                unit_price: it.price === 'N/A' ? 0 : (parseFloat(it.price) || 0),
                subtotal: it.total === 'N/A' ? 0 : (parseFloat(it.total) || 0),
                remarks: it.remarks || ''
            }));

            return res.json({
                success: true,
                data: {
                    id: archiveRow.id,
                    dr_number: archiveRow.dr_number,
                    delivery_date: archiveRow.delivery_date,
                    company_name: archiveRow.bill_to,
                    client_address: 'Philippines',
                    client_phone: '-',
                    po_number: archiveRow.po_number || '-',
                    so_number: archiveRow.so_number || '-',
                    billing_policy: 'ACTUAL_DELIVERY',
                    driver_name: archiveRow.delivered_by || 'Logistics Driver',
                    vehicle_plate: 'NKB-LOGISTICS',
                    notes: archiveRow.note || '',
                    prepared_by: archiveRow.prepared_by,
                    qc_approved: archiveRow.qc_approved,
                    received_by: archiveRow.received_by,
                    status: archiveRow.status || 'COMPLETED',
                    source: archiveRow.source,
                    items: formattedItems,
                    acceptance: null,
                    returns: []
                }
            });
        }

        return res.status(404).json({ success: false, error: 'Delivery Receipt not found.' });
    }

    if (req.user.role === 'CLIENT' && dr.client_id !== req.clientId) {
        return res.status(403).json({ success: false, error: 'Access denied.', code: 'FORBIDDEN' });
    }

    const items = db.prepare(`
        SELECT di.*, COALESCE(poi.item_name, p.name) as product_name, p.sku, p.unit, p.description as product_description,
               b.batch_number, b.production_date, b.expiry_date,
               poi.target_quantity as po_target_quantity,
               (SELECT SUM(di2.delivered_quantity) 
                FROM delivery_items di2 
                JOIN delivery_receipts dr2 ON dr2.id = di2.dr_id 
                WHERE dr2.po_id = cur_dr.po_id AND di2.product_id = di.product_id AND dr2.status != 'CANCELLED') as cumulative_delivered_quantity
        FROM delivery_items di
        JOIN delivery_receipts cur_dr ON cur_dr.id = di.dr_id
        JOIN products p ON di.product_id = p.id
        JOIN production_batches b ON di.batch_id = b.id
        LEFT JOIN purchase_order_items poi ON poi.po_id = cur_dr.po_id AND poi.product_id = di.product_id
        WHERE di.dr_id = ?
    `).all(id);

    const acceptance = db.prepare(`
        SELECT da.*, u.name as accepted_by_user_name, u.email as accepted_by_user_email
        FROM dr_acceptances da
        JOIN users u ON da.client_user_id = u.id
        WHERE da.dr_id = ?
    `).get(id);

    const returnsList = db.prepare(`
        SELECT r.*, p.name as product_name, b.batch_number
        FROM returns r
        JOIN products p ON r.product_id = p.id
        JOIN production_batches b ON r.batch_id = b.id
        WHERE r.dr_id = ?
    `).all(id);

    return res.json({
        success: true,
        data: {
            ...dr,
            items,
            acceptance,
            returns: returnsList
        }
    });
});

/**
 * POST /api/deliveries
 * Admin / Warehouse / Production creates a new Delivery Receipt
 */
router.post('/', authenticateToken, requireRoles('ADMIN', 'WAREHOUSE', 'PRODUCTION'), async (req, res) => {
    const { po_id, jo_id, delivery_date, driver_name, vehicle_plate, notes, items } = req.body;

    if (!po_id || !items || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ success: false, error: 'PO ID and at least one delivery item are required.' });
    }

    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(po_id);
    if (!po) {
        return res.status(404).json({ success: false, error: 'Purchase Order not found.' });
    }

    if (po.status === 'DRAFT' || po.status === 'CANCELLED' || po.status === 'VOIDED') {
        return res.status(400).json({ success: false, error: `Cannot deliver for PO in status "${po.status}".` });
    }

    const createDrTx = db.transaction(() => {
        const drId = uuidv4();
        const drNumber = getNextDocumentNumber('DR');

        db.prepare(`
            INSERT INTO delivery_receipts
            (id, dr_number, client_id, po_id, jo_id, delivery_date, driver_name, vehicle_plate, status, notes, dispatched_by, dispatched_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_CLIENT_ACCEPTANCE', ?, ?, datetime('now', 'localtime'), ?)
        `).run(
            drId,
            drNumber,
            po.client_id,
            po_id,
            jo_id || null,
            delivery_date || getManilaDate(),
            driver_name || null,
            vehicle_plate || null,
            notes || null,
            req.user.id,
            req.user.id
        );

        const insertItemStmt = db.prepare(`
            INSERT INTO delivery_items
            (id, dr_id, product_id, batch_id, delivered_quantity, accepted_quantity, rejected_quantity, unit_price)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
        `);

        for (const item of items) {
            const deliveredQty = parseInt(item.delivered_quantity);
            if (isNaN(deliveredQty) || deliveredQty <= 0) {
                throw new Error('Delivered quantity must be greater than 0.');
            }

            // Fetch PO item price
            const poItem = db.prepare('SELECT unit_price FROM purchase_order_items WHERE po_id = ? AND product_id = ?').get(po_id, item.product_id);
            const unitPrice = item.unit_price !== undefined ? parseFloat(item.unit_price) : (poItem ? poItem.unit_price : 0.0);

            insertItemStmt.run(
                uuidv4(),
                drId,
                item.product_id,
                item.batch_id,
                deliveredQty,
                unitPrice
            );

            // Deduct stock from finished goods inventory for this dispatch
            recordMovement({
                productId: item.product_id,
                batchId: item.batch_id,
                movementType: 'DELIVERY',
                quantity: -deliveredQty,
                referenceType: 'DR',
                referenceId: drNumber,
                notes: `Dispatched on ${drNumber} to client`,
                createdBy: req.user.id
            });

            // Synchronize delivered_quantity in purchase_order_items
            db.prepare(`
                UPDATE purchase_order_items
                SET delivered_quantity = (
                    SELECT COALESCE(SUM(di.delivered_quantity), 0)
                    FROM delivery_items di
                    JOIN delivery_receipts dr ON di.dr_id = dr.id
                    WHERE dr.po_id = ? AND di.product_id = ? AND dr.status != 'CANCELLED'
                )
                WHERE po_id = ? AND product_id = ?
            `).run(po_id, item.product_id, po_id, item.product_id);
        }

        // Update PO status to PARTIALLY_DELIVERED if partially dispatched
        const poRemaining = db.prepare(`
            SELECT SUM(CASE WHEN poi.delivered_quantity >= poi.target_quantity THEN 0 ELSE 1 END) as undelivered_count
            FROM purchase_order_items poi
            WHERE poi.po_id = ?
        `).get(po_id);

        if (poRemaining && poRemaining.undelivered_count > 0) {
            db.prepare(`
                UPDATE purchase_orders
                SET status = 'PARTIALLY_DELIVERED', updated_at = datetime('now', 'localtime')
                WHERE id = ? AND status IN ('APPROVED', 'IN_PRODUCTION')
            `).run(po_id);
        }

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'CREATE_DR',
            entityType: 'DELIVERY_RECEIPT',
            entityId: drNumber,
            details: { drId, drNumber, poId: po_id, itemsCount: items.length }
        });

        return { drId, drNumber };
    });

    try {
        const result = createDrTx();

        // Automated Telegram Bot Dispatch Milestone Alert
        let dispatchAlert = null;
        try {
            dispatchAlert = await sendAutomatedDispatchAlert({
                drId: result.drId,
                trigger: 'AUTOMATED',
                sentBy: req.user.id
            });
        } catch (notifErr) {
            console.warn('Automated dispatch alert notice:', notifErr.message);
        }

        const createdDR = db.prepare('SELECT * FROM delivery_receipts WHERE id = ?').get(result.drId);
        return res.status(201).json({
            success: true,
            data: createdDR,
            dispatchAlert
        });
    } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
    }
});

/**
 * PUT /api/deliveries/:id
 * Admin / Warehouse / Production updates an existing Delivery Receipt (driver, vehicle, date, notes)
 */
router.put('/:id', authenticateToken, requireRoles('ADMIN', 'WAREHOUSE', 'PRODUCTION'), (req, res) => {
    const { id } = req.params;
    const { delivery_date, driver_name, vehicle_plate, notes } = req.body;

    const dr = db.prepare('SELECT * FROM delivery_receipts WHERE id = ?').get(id);
    if (!dr) {
        return res.status(404).json({ success: false, error: 'Delivery Receipt not found.' });
    }

    if (dr.status === 'ACCEPTED' || dr.status === 'INVOICED') {
        return res.status(400).json({ success: false, error: `Cannot modify Delivery Receipt in status "${dr.status}".` });
    }

    const newDate = delivery_date || dr.delivery_date;
    const newDriver = driver_name !== undefined ? driver_name : dr.driver_name;
    const newPlate = vehicle_plate !== undefined ? vehicle_plate : dr.vehicle_plate;
    const newNotes = notes !== undefined ? notes : dr.notes;

    db.prepare(`
        UPDATE delivery_receipts
        SET delivery_date = ?, driver_name = ?, vehicle_plate = ?, notes = ?, updated_at = datetime('now', 'localtime')
        WHERE id = ?
    `).run(newDate, newDriver, newPlate, newNotes, id);

    logAudit({
        userId: req.user.id,
        userName: req.user.name,
        userRole: req.user.role,
        action: 'UPDATE_DR',
        entityType: 'DELIVERY_RECEIPT',
        entityId: dr.dr_number,
        details: { drId: id, drNumber: dr.dr_number, delivery_date: newDate, driver_name: newDriver, vehicle_plate: newPlate }
    });

    const updated = db.prepare('SELECT * FROM delivery_receipts WHERE id = ?').get(id);
    return res.json({ success: true, message: 'Delivery Receipt updated successfully.', data: updated });
});

/**
 * POST /api/deliveries/:id/accept
 * Client Digital DR Acceptance
 */
router.post('/:id/accept', authenticateToken, enforceClientIsolation, (req, res) => {
    const { id } = req.params;
    const { signer_name, signer_title, signature_data, signature_type, items, acceptance_notes } = req.body;

    const dr = db.prepare('SELECT * FROM delivery_receipts WHERE id = ?').get(id);
    if (!dr) {
        return res.status(404).json({ success: false, error: 'Delivery Receipt not found.' });
    }

    if (req.user.role === 'CLIENT' && dr.client_id !== req.clientId) {
        return res.status(403).json({ success: false, error: 'Access denied.', code: 'FORBIDDEN' });
    }

    if (req.user.role !== 'CLIENT') {
        const allowedRoles = ['ACCOUNTING', 'ADMIN', 'SUPER_ADMIN', 'IT_ADMIN', 'CEO'];
        if (!allowedRoles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                error: 'Access denied. Recording client product receiving is assigned to Accounting and Administration.',
                code: 'FORBIDDEN'
            });
        }
    }

    if (dr.status === 'ACCEPTED' || dr.status === 'INVOICED') {
        return res.status(400).json({ success: false, error: `Delivery Receipt is already ${dr.status}.` });
    }

    if (!signer_name) {
        return res.status(400).json({ success: false, error: 'Signer name is required for digital acceptance.' });
    }

    const currentItems = db.prepare('SELECT * FROM delivery_items WHERE dr_id = ?').all(id);

    const acceptTx = db.transaction(() => {
        let totalDelivered = 0;
        let totalAccepted = 0;
        let totalRejected = 0;

        for (const currentItem of currentItems) {
            totalDelivered += currentItem.delivered_quantity;

            // Check if specific accepted/rejected quantities were passed
            let acceptedQty = currentItem.delivered_quantity;
            let rejectedQty = 0;
            let rejectReason = '';

            if (items && Array.isArray(items)) {
                const passedItem = items.find(i => i.id === currentItem.id || i.product_id === currentItem.product_id);
                if (passedItem) {
                    acceptedQty = passedItem.accepted_quantity !== undefined ? parseInt(passedItem.accepted_quantity) : currentItem.delivered_quantity;
                    rejectedQty = passedItem.rejected_quantity !== undefined ? parseInt(passedItem.rejected_quantity) : 0;
                    rejectReason = passedItem.reason || 'Damaged or defective units reported by client';
                }
            }

            if (acceptedQty + rejectedQty > currentItem.delivered_quantity) {
                throw new Error(`Total accepted (${acceptedQty}) + rejected (${rejectedQty}) cannot exceed delivered quantity (${currentItem.delivered_quantity}).`);
            }

            totalAccepted += acceptedQty;
            totalRejected += rejectedQty;

            // Update item
            db.prepare(`
                UPDATE delivery_items
                SET accepted_quantity = ?, rejected_quantity = ?
                WHERE id = ?
            `).run(acceptedQty, rejectedQty, currentItem.id);

            // Log rejection / return if any
            if (rejectedQty > 0) {
                db.prepare(`
                    INSERT INTO returns
                    (id, dr_id, product_id, batch_id, rejected_quantity, reason, notes, status, created_by)
                    VALUES (?, ?, ?, ?, ?, ?, ?, 'LOGGED', ?)
                `).run(
                    uuidv4(),
                    id,
                    currentItem.product_id,
                    currentItem.batch_id,
                    rejectedQty,
                    rejectReason,
                    `Client rejected ${rejectedQty} units during DR acceptance.`,
                    req.user.id
                );
            }
        }

        // Insert DR Acceptance
        db.prepare(`
            INSERT INTO dr_acceptances
            (id, dr_id, client_user_id, signer_name, signer_title, signature_data, signature_type, total_delivered_quantity, total_accepted_quantity, total_rejected_quantity, acceptance_notes, ip_address, user_agent)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            uuidv4(),
            id,
            req.user.id,
            signer_name.trim(),
            signer_title ? signer_title.trim() : (req.user.role === 'ACCOUNTING' ? 'Authorized Client Signatory (Verified by Accounting)' : 'Authorized Signatory'),
            signature_data || (req.user.role === 'CLIENT' ? `Digitally Signed by ${signer_name}` : `Product Received confirmed by ${signer_name} (Recorded by ${req.user.name || req.user.role})`),
            signature_type || (req.user.role === 'CLIENT' ? 'DRAWN' : 'TYPED'),
            totalDelivered,
            totalAccepted,
            totalRejected,
            acceptance_notes || null,
            req.ip,
            req.headers['user-agent'] || null
        );

        // Update DR Status to ACCEPTED
        db.prepare(`
            UPDATE delivery_receipts
            SET status = 'ACCEPTED', updated_at = datetime('now', 'localtime')
            WHERE id = ?
        `).run(id);

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'ACCEPT_DR',
            entityType: 'DELIVERY_RECEIPT',
            entityId: dr.dr_number,
            details: {
                drId: id,
                drNumber: dr.dr_number,
                totalDelivered,
                totalAccepted,
                totalRejected,
                signerName: signer_name
            },
            ipAddress: req.ip
        });

        return { totalDelivered, totalAccepted, totalRejected };
    });

    try {
        const result = acceptTx();
        const updated = db.prepare('SELECT * FROM delivery_receipts WHERE id = ?').get(id);
        return res.json({
            success: true,
            message: `Delivery Receipt accepted successfully (${result.totalAccepted} pcs accepted). Ready for invoicing.`,
            data: updated
        });
    } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
    }
});

/**
 * GET /api/deliveries/:id/dispatch-alert
 * Retrieve pre-formatted Telegram dispatch notice and bot status
 */
router.get('/:id/dispatch-alert', authenticateToken, enforceClientIsolation, (req, res) => {
    try {
        const dr = db.prepare(`
            SELECT dr.*, po.po_number, c.company_name, c.contact_person, c.phone as client_phone,
                   c.telegram_chat_id as client_telegram_chat_id, c.telegram_username as client_telegram_username
            FROM delivery_receipts dr
            JOIN purchase_orders po ON dr.po_id = po.id
            JOIN clients c ON dr.client_id = c.id
            WHERE dr.id = ?
        `).get(req.params.id);

        if (!dr) {
            return res.status(404).json({ success: false, error: 'Delivery Receipt not found.' });
        }

        if (req.user.role === 'CLIENT' && dr.client_id !== req.clientId) {
            return res.status(403).json({ success: false, error: 'Access denied.' });
        }

        const items = db.prepare(`
            SELECT di.*, COALESCE(poi.item_name, p.name) as product_name
            FROM delivery_items di
            JOIN products p ON di.product_id = p.id
            LEFT JOIN purchase_order_items poi ON poi.po_id = ? AND poi.product_id = di.product_id
            WHERE di.dr_id = ?
        `).all(dr.po_id, dr.id);

        const client = {
            company_name: dr.company_name,
            contact_person: dr.contact_person,
            phone: dr.client_phone,
            telegram_chat_id: dr.client_telegram_chat_id,
            telegram_username: dr.client_telegram_username
        };

        const message = dr.dispatch_message || generateDispatchAlertMessage({
            client,
            po: { po_number: dr.po_number },
            dr,
            items
        });

        const { getTelegramConfig } = require('../services/telegramService');
        const tgConfig = getTelegramConfig();
        const targetChat = dr.client_telegram_chat_id || dr.client_telegram_username || '';
        const telegramUrl = getTelegramUrl(targetChat, message);
        const history = getDispatchNotificationsForDR(dr.id);

        return res.json({
            success: true,
            data: {
                drId: dr.id,
                drNumber: dr.dr_number,
                poNumber: dr.po_number,
                clientId: dr.client_id,
                recipientName: dr.contact_person || dr.company_name,
                recipientTelegram: targetChat,
                telegramChatId: dr.client_telegram_chat_id || null,
                telegramUsername: dr.client_telegram_username || null,
                message,
                telegramUrl,
                telegramNotifiedAt: dr.telegram_notified_at,
                botConfigured: !!tgConfig.botToken,
                botUsername: tgConfig.botUsername || 'NKBManufbot',
                defaultChatIdConfigured: !!tgConfig.defaultChatId,
                history
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

/**
 * POST /api/deliveries/:id/send-dispatch-alert
 * Manually trigger or re-send dispatch alert directly via Telegram Bot
 */
router.post('/:id/send-dispatch-alert', authenticateToken, requireRoles('ADMIN', 'WAREHOUSE', 'PRODUCTION', 'LOGISTICS'), async (req, res) => {
    try {
        const { channel = 'TELEGRAM' } = req.body || {};
        const result = await sendAutomatedDispatchAlert({
            drId: req.params.id,
            trigger: 'MANUAL',
            sentBy: req.user.id,
            channel
        });

        const telegramSent = !!(result.telegramResult && result.telegramResult.success);

        logAudit({
            userId: req.user.id,
            userName: req.user.name,
            userRole: req.user.role,
            action: 'SEND_DISPATCH_ALERT',
            entityType: 'DELIVERY_RECEIPT',
            entityId: result.drNumber,
            details: { drId: req.params.id, recipientTelegram: result.recipientTelegram, channel, telegramSent }
        });

        return res.json({
            success: true,
            telegramSent,
            telegramResult: result.telegramResult,
            message: telegramSent
                ? `Telegram Bot dispatch alert sent to ${result.recipientName}!`
                : (result.telegramResult?.error || `Dispatch milestone recorded for ${result.recipientName}.`),
            data: result
        });
    } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
    }
});

/**
 * GET /api/deliveries/:id/dispatch-notifications
 * History of notifications sent for this DR
 */
router.get('/:id/dispatch-notifications', authenticateToken, (req, res) => {
    try {
        const history = getDispatchNotificationsForDR(req.params.id);
        return res.json({ success: true, data: history });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
