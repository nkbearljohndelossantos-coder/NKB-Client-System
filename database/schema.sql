-- NKB Manufacturing & Trading Database Schema
-- SQLite3 with Foreign Keys Enabled

PRAGMA foreign_keys = ON;

-- Document Sequence Counters for Transaction-Safe Numbering
CREATE TABLE IF NOT EXISTS document_sequences (
    doc_type TEXT PRIMARY KEY,
    current_year INTEGER NOT NULL,
    last_sequence INTEGER NOT NULL DEFAULT 0
);

-- Users Table
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    plain_password TEXT,
    role TEXT NOT NULL CHECK (role IN ('SUPER_ADMIN', 'IT_ADMIN', 'ADMIN', 'CEO', 'QC', 'PURCHASING', 'PRODUCTION', 'WAREHOUSE', 'ACCOUNTING', 'INVENTORY', 'COMPOUNDING', 'CLIENT', 'VYUCEUTICAL_OPERATOR')),
    client_id TEXT,
    phone TEXT,
    whatsapp_number TEXT,
    telegram_chat_id TEXT,
    telegram_username TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    last_active_at TEXT,
    security_pin TEXT,
    auto_lock_minutes INTEGER DEFAULT 5,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
);

-- Employees Roster Table
CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY,
    employee_id TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    department TEXT,
    credit_limit REAL DEFAULT 0,
    current_balance REAL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    barcode_number TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Clients Table
CREATE TABLE IF NOT EXISTS clients (
    id TEXT PRIMARY KEY,
    company_name TEXT NOT NULL,
    contact_person TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    phone TEXT NOT NULL,
    telegram_chat_id TEXT,
    telegram_username TEXT,
    address TEXT NOT NULL,
    tin TEXT,
    is_vyuceutical_ops INTEGER NOT NULL DEFAULT 0,
    default_billing_policy TEXT NOT NULL DEFAULT 'ACTUAL_DELIVERY' CHECK (default_billing_policy IN ('ACTUAL_DELIVERY', 'FIXED_PO_BUFFER')),
    default_tolerance_percent REAL NOT NULL DEFAULT 10.0,
    credit_limit REAL NOT NULL DEFAULT 500000.0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Products Table
CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    sku TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    size TEXT DEFAULT NULL,
    category TEXT NOT NULL DEFAULT 'Cosmetics',
    description TEXT,
    unit TEXT NOT NULL DEFAULT 'pcs',
    default_price REAL NOT NULL,
    formula_code TEXT,
    shelf_life_months INTEGER NOT NULL DEFAULT 24,
    current_stock INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Product Categories Table
CREATE TABLE IF NOT EXISTS product_categories (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Order Categories with Color Coding
CREATE TABLE IF NOT EXISTS order_categories (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    color TEXT NOT NULL DEFAULT '#8b5cf6',
    description TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Client-Specific Product Catalog & Custom Pricing Table
CREATE TABLE IF NOT EXISTS client_product_prices (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    custom_name TEXT,
    custom_price REAL NOT NULL CHECK (custom_price >= 0),
    custom_sku TEXT,
    custom_formula_code TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    UNIQUE(client_id, product_id)
);

-- Purchase Orders (PO)
CREATE TABLE IF NOT EXISTS purchase_orders (
    id TEXT PRIMARY KEY,
    po_number TEXT UNIQUE NOT NULL,
    so_number TEXT,
    customer_po_number TEXT,
    client_id TEXT NOT NULL,
    po_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    expected_delivery_date TEXT,
    tolerance_percent REAL NOT NULL DEFAULT 10.0,
    billing_policy TEXT NOT NULL DEFAULT 'ACTUAL_DELIVERY' CHECK (billing_policy IN ('ACTUAL_DELIVERY', 'FIXED_PO_BUFFER')),
    status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'IN_PRODUCTION', 'PARTIALLY_DELIVERED', 'COMPLETED', 'CANCELLED', 'VOIDED')),
    category TEXT,
    category_color TEXT,
    notes TEXT,
    form_of_payment TEXT DEFAULT 'COD / Bank Transfer',
    subtotal REAL NOT NULL DEFAULT 0.0,
    tax_percent REAL NOT NULL DEFAULT 0.0,
    tax_amount REAL NOT NULL DEFAULT 0.0,
    grand_total REAL NOT NULL DEFAULT 0.0,
    downpayment_type TEXT DEFAULT 'PERCENTAGE',
    downpayment_value REAL DEFAULT 0.0,
    downpayment_amount REAL DEFAULT 0.0,
    payment_made REAL DEFAULT 0.0,
    accounting_confirmed INTEGER NOT NULL DEFAULT 0,
    accounting_confirmed_at TEXT,
    accounting_confirmed_by TEXT,
    inventory_confirmed INTEGER NOT NULL DEFAULT 0,
    inventory_confirmed_at TEXT,
    inventory_confirmed_by TEXT,
    raw_materials_status TEXT DEFAULT 'PENDING_CHECK',
    formulation_converted INTEGER NOT NULL DEFAULT 0,
    formulation_converted_at TEXT,
    priority_status TEXT NOT NULL DEFAULT 'NORMAL',
    priority_order INTEGER NOT NULL DEFAULT 100,
    is_active_today INTEGER NOT NULL DEFAULT 0,
    production_notes TEXT,
    created_by TEXT NOT NULL,
    approved_by TEXT,
    approved_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Operator Monitoring Notes on Purchase Orders
CREATE TABLE IF NOT EXISTS po_operator_notes (
    id TEXT PRIMARY KEY,
    po_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    user_name TEXT,
    user_role TEXT,
    note_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_po_operator_notes_po_id ON po_operator_notes(po_id);
CREATE INDEX IF NOT EXISTS idx_po_operator_notes_user_id ON po_operator_notes(user_id);

-- Supply Requisitions for Purchasing Department
CREATE TABLE IF NOT EXISTS supply_requests (
    id TEXT PRIMARY KEY,
    po_id TEXT NOT NULL DEFAULT 'WAREHOUSE-STOCK',
    requested_by TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT 'Purchasing Department',
    materials_needed TEXT NOT NULL,
    urgency TEXT NOT NULL DEFAULT 'NORMAL',
    target_date TEXT,
    notes TEXT,
    bom_items TEXT,
    status TEXT NOT NULL DEFAULT 'SUBMITTED',
    qc_status TEXT,
    qc_notes TEXT,
    qc_inspected_by TEXT,
    qc_inspected_at TEXT,
    purchasing_response TEXT,
    purchasing_response_notes TEXT,
    purchasing_responded_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (requested_by) REFERENCES users(id)
);

-- Purchase Order Items
CREATE TABLE IF NOT EXISTS purchase_order_items (
    id TEXT PRIMARY KEY,
    po_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    item_name TEXT,
    target_quantity INTEGER NOT NULL CHECK (target_quantity > 0),
    min_allowed_quantity INTEGER NOT NULL,
    max_allowed_quantity INTEGER NOT NULL,
    unit_price REAL NOT NULL CHECK (unit_price >= 0),
    subtotal REAL NOT NULL,
    delivered_quantity INTEGER NOT NULL DEFAULT 0,
    delivery_date TEXT,
    size TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

-- Job Orders (JO)
CREATE TABLE IF NOT EXISTS job_orders (
    id TEXT PRIMARY KEY,
    jo_number TEXT UNIQUE NOT NULL,
    po_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    target_quantity INTEGER NOT NULL CHECK (target_quantity > 0),
    scheduled_start_date TEXT,
    scheduled_end_date TEXT,
    assigned_team TEXT DEFAULT 'Formulation & Bottling Team Alpha',
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'IN_PRODUCTION', 'COMPLETED', 'CANCELLED')),
    notes TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Production Batches
CREATE TABLE IF NOT EXISTS production_batches (
    id TEXT PRIMARY KEY,
    batch_number TEXT UNIQUE NOT NULL,
    jo_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    formula_code TEXT,
    production_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    expiry_date TEXT NOT NULL,
    target_quantity INTEGER NOT NULL CHECK (target_quantity > 0),
    actual_yield INTEGER NOT NULL DEFAULT 0,
    variance_quantity INTEGER NOT NULL DEFAULT 0,
    variance_percent REAL NOT NULL DEFAULT 0.0,
    status TEXT NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED', 'MIXING', 'BOTTLING', 'QC_PASSED', 'EXCEPTION_REQUIRES_APPROVAL', 'APPROVED_FOR_DISPATCH', 'COMPLETED', 'REJECTED')),
    compounding_operator TEXT,
    bottling_lead TEXT,
    qc_inspector TEXT,
    line_assignment TEXT,
    qc_notes TEXT,
    qc_passed_by TEXT,
    qc_passed_at TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (jo_id) REFERENCES job_orders(id) ON DELETE RESTRICT,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Batch Yields / Logs
CREATE TABLE IF NOT EXISTS batch_yields (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    target_quantity INTEGER NOT NULL,
    actual_yield INTEGER NOT NULL,
    variance_quantity INTEGER NOT NULL,
    variance_percent REAL NOT NULL,
    logged_by TEXT NOT NULL,
    notes TEXT,
    FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
    FOREIGN KEY (logged_by) REFERENCES users(id)
);

-- Overrun Approvals (For Yield Exceeding Tolerance Limit)
CREATE TABLE IF NOT EXISTS overrun_approvals (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    po_id TEXT NOT NULL,
    target_quantity INTEGER NOT NULL,
    actual_yield INTEGER NOT NULL,
    max_tolerance_quantity INTEGER NOT NULL,
    excess_quantity INTEGER NOT NULL,
    approved_quantity INTEGER NOT NULL,
    reason TEXT NOT NULL,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    approved_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    FOREIGN KEY (approved_by) REFERENCES users(id)
);

-- Delivery Receipts (DR)
CREATE TABLE IF NOT EXISTS delivery_receipts (
    id TEXT PRIMARY KEY,
    dr_number TEXT UNIQUE NOT NULL,
    client_id TEXT NOT NULL,
    po_id TEXT NOT NULL,
    jo_id TEXT,
    delivery_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    driver_name TEXT,
    vehicle_plate TEXT,
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'DISPATCHED', 'PENDING_CLIENT_ACCEPTANCE', 'ACCEPTED', 'INVOICED', 'REJECTED', 'CANCELLED')),
    notes TEXT,
    dispatched_by TEXT,
    dispatched_at TEXT,
    telegram_notified_at TEXT,
    whatsapp_notified_at TEXT,
    sms_notified_at TEXT,
    dispatch_message TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    FOREIGN KEY (jo_id) REFERENCES job_orders(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Delivery Items
CREATE TABLE IF NOT EXISTS delivery_items (
    id TEXT PRIMARY KEY,
    dr_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    delivered_quantity INTEGER NOT NULL CHECK (delivered_quantity > 0),
    accepted_quantity INTEGER NOT NULL DEFAULT 0,
    rejected_quantity INTEGER NOT NULL DEFAULT 0,
    unit_price REAL NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE RESTRICT
);

-- DR Acceptances (Digital Sign-off by Client)
CREATE TABLE IF NOT EXISTS dr_acceptances (
    id TEXT PRIMARY KEY,
    dr_id TEXT UNIQUE NOT NULL,
    client_user_id TEXT NOT NULL,
    signer_name TEXT NOT NULL,
    signer_title TEXT,
    signature_data TEXT, -- Base64 digital canvas or signature text
    signature_type TEXT NOT NULL DEFAULT 'DRAWN' CHECK (signature_type IN ('DRAWN', 'TYPED')),
    total_delivered_quantity INTEGER NOT NULL,
    total_accepted_quantity INTEGER NOT NULL,
    total_rejected_quantity INTEGER NOT NULL DEFAULT 0,
    acceptance_notes TEXT,
    ip_address TEXT,
    user_agent TEXT,
    accepted_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE CASCADE,
    FOREIGN KEY (client_user_id) REFERENCES users(id)
);

-- Returns / Rejections Table
CREATE TABLE IF NOT EXISTS returns (
    id TEXT PRIMARY KEY,
    dr_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    rejected_quantity INTEGER NOT NULL CHECK (rejected_quantity > 0),
    reason TEXT NOT NULL,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'LOGGED' CHECK (status IN ('LOGGED', 'REPLACED', 'CREDITED', 'DISPOSED')),
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE RESTRICT,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Sales Invoices (SI)
CREATE TABLE IF NOT EXISTS sales_invoices (
    id TEXT PRIMARY KEY,
    invoice_number TEXT UNIQUE NOT NULL,
    client_id TEXT NOT NULL,
    dr_id TEXT UNIQUE NOT NULL,
    po_id TEXT NOT NULL,
    invoice_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    due_date TEXT NOT NULL,
    billing_policy TEXT NOT NULL DEFAULT 'ACTUAL_DELIVERY' CHECK (billing_policy IN ('ACTUAL_DELIVERY', 'FIXED_PO_BUFFER')),
    subtotal REAL NOT NULL,
    tax_percent REAL NOT NULL DEFAULT 0.0,
    tax_amount REAL NOT NULL DEFAULT 0.0,
    discount_amount REAL NOT NULL DEFAULT 0.0,
    total_amount REAL NOT NULL,
    paid_amount REAL NOT NULL DEFAULT 0.0,
    balance_due REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID')),
    notes TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE RESTRICT,
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Invoice Items
CREATE TABLE IF NOT EXISTS invoice_items (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    batch_id TEXT,
    po_quantity INTEGER NOT NULL,
    delivered_quantity INTEGER NOT NULL,
    accepted_quantity INTEGER NOT NULL,
    billable_quantity INTEGER NOT NULL,
    unit_price REAL NOT NULL,
    line_total REAL NOT NULL,
    is_overrun INTEGER NOT NULL DEFAULT 0,
    overrun_quantity INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE SET NULL
);

-- Payments
CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    payment_number TEXT UNIQUE NOT NULL,
    invoice_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    payment_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    amount REAL NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL CHECK (payment_method IN ('BANK_TRANSFER', 'CHECK', 'CASH', 'GCASH', 'ONLINE_BANKING')),
    reference_number TEXT NOT NULL,
    bank_name TEXT,
    check_number TEXT,
    attachment_url TEXT,
    notes TEXT,
    recorded_by TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE RESTRICT,
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    FOREIGN KEY (recorded_by) REFERENCES users(id)
);

-- Cheque Payables & COO Approvals Integration
CREATE TABLE IF NOT EXISTS cheque_payables (
    id TEXT PRIMARY KEY,
    request_number TEXT UNIQUE NOT NULL,
    payee_name TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    cheque_date TEXT NOT NULL,
    bank_name TEXT NOT NULL,
    bank_account_number TEXT,
    cheque_number TEXT,
    category TEXT NOT NULL,
    purpose TEXT NOT NULL,
    invoice_reference TEXT,
    attachment_url TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING_COO_APPROVAL' CHECK (status IN ('PENDING_COO_APPROVAL', 'CONFIRMED', 'ISSUED', 'CLEARED', 'REJECTED', 'VOIDED')),
    requested_by TEXT NOT NULL,
    requested_by_name TEXT NOT NULL,
    coo_decision TEXT,
    coo_confirmed_by TEXT,
    coo_confirmed_at TEXT,
    coo_notes TEXT,
    api_key_used TEXT DEFAULT 'nkb_inv_live_6ae6965c1ca61aef54939d6b1ecfac1b',
    is_imported INTEGER NOT NULL DEFAULT 0,
    import_batch_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (requested_by) REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_payables_status ON cheque_payables(status);
CREATE INDEX IF NOT EXISTS idx_payables_category ON cheque_payables(category);
CREATE INDEX IF NOT EXISTS idx_payables_date ON cheque_payables(cheque_date);

-- Client Reserved Buffer Stock (For Option B: FIXED_PO_BUFFER)
CREATE TABLE IF NOT EXISTS client_buffer_stock (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    source_batch_id TEXT NOT NULL,
    source_po_id TEXT NOT NULL,
    source_dr_id TEXT,
    initial_quantity INTEGER NOT NULL CHECK (initial_quantity > 0),
    quantity_released INTEGER NOT NULL DEFAULT 0,
    quantity_remaining INTEGER NOT NULL CHECK (quantity_remaining >= 0),
    date_reserved TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    expiry_date TEXT,
    status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'RESERVED', 'PARTIALLY_RELEASED', 'RELEASED', 'CONSUMED', 'EXPIRED')),
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (source_batch_id) REFERENCES production_batches(id) ON DELETE RESTRICT,
    FOREIGN KEY (source_po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT
);

-- Inventory Movements
CREATE TABLE IF NOT EXISTS inventory_movements (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    batch_id TEXT,
    movement_type TEXT NOT NULL CHECK (movement_type IN ('PRODUCTION_OUTPUT', 'DELIVERY', 'RETURN', 'BUFFER_RESERVATION', 'BUFFER_RELEASE', 'ADJUSTMENT')),
    quantity INTEGER NOT NULL, -- Positive for in, Negative for out
    balance_after INTEGER NOT NULL,
    reference_type TEXT NOT NULL, -- 'BATCH', 'DR', 'RETURN', 'BUFFER', 'MANUAL'
    reference_id TEXT NOT NULL,
    notes TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by) REFERENCES users(id)
);

-- Supply Requests (Purchasing Department requisitions from Inventory)
CREATE TABLE IF NOT EXISTS supply_requests (
    id TEXT PRIMARY KEY,
    po_id TEXT NOT NULL DEFAULT 'WAREHOUSE-STOCK',
    requested_by TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT 'Purchasing Department',
    materials_needed TEXT NOT NULL,
    urgency TEXT NOT NULL DEFAULT 'NORMAL',
    target_date TEXT,
    notes TEXT,
    bom_items TEXT,
    status TEXT NOT NULL DEFAULT 'SUBMITTED',
    qc_status TEXT,
    qc_notes TEXT,
    qc_inspected_by TEXT,
    qc_inspected_at TEXT,
    purchasing_response TEXT,
    purchasing_response_notes TEXT,
    purchasing_responded_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT
);

-- Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    user_name TEXT,
    user_role TEXT,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    details TEXT,
    ip_address TEXT,
    timestamp TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Create Indexes for High Performance
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_client ON users(client_id);
CREATE INDEX IF NOT EXISTS idx_po_client ON purchase_orders(client_id);
CREATE INDEX IF NOT EXISTS idx_po_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_jo_po ON job_orders(po_id);
CREATE INDEX IF NOT EXISTS idx_batches_jo ON production_batches(jo_id);
CREATE INDEX IF NOT EXISTS idx_dr_client ON delivery_receipts(client_id);
CREATE INDEX IF NOT EXISTS idx_dr_status ON delivery_receipts(status);
CREATE INDEX IF NOT EXISTS idx_invoices_client ON sales_invoices(client_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON sales_invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_dr ON sales_invoices(dr_id);
CREATE INDEX IF NOT EXISTS idx_buffer_client ON client_buffer_stock(client_id);
CREATE INDEX IF NOT EXISTS idx_inventory_product ON inventory_movements(product_id);

-- Chat System Messages Table
CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL,
    receiver_id TEXT,
    channel_type TEXT NOT NULL DEFAULT 'DIRECT',
    target_role TEXT,
    message TEXT NOT NULL,
    is_support INTEGER NOT NULL DEFAULT 0,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cm_sender ON chat_messages(sender_id);
CREATE INDEX IF NOT EXISTS idx_cm_receiver ON chat_messages(receiver_id);
CREATE INDEX IF NOT EXISTS idx_cm_channel ON chat_messages(channel_type);

-- Product Chemical Formulations Table (Confidential R&D / Bill of Materials)
CREATE TABLE IF NOT EXISTS product_formulations (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    formula_code TEXT NOT NULL,
    name TEXT NOT NULL,
    compounding_code TEXT,
    active_version TEXT DEFAULT 'V1.0',
    version_status TEXT DEFAULT 'APPROVED',
    fms_formula_id INTEGER,
    base_dose_qty REAL NOT NULL DEFAULT 1.0,
    base_unit TEXT NOT NULL DEFAULT 'pcs',
    instructions TEXT,
    is_confidential INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_pf_product ON product_formulations(product_id);
CREATE INDEX IF NOT EXISTS idx_pf_formula_code ON product_formulations(formula_code);
CREATE INDEX IF NOT EXISTS idx_pf_compounding_code ON product_formulations(compounding_code);

-- Formulation Ingredients (Bill of Materials Items)
CREATE TABLE IF NOT EXISTS formulation_ingredients (
    id TEXT PRIMARY KEY,
    formulation_id TEXT NOT NULL,
    material_code TEXT NOT NULL,
    material_name TEXT NOT NULL,
    phase TEXT NOT NULL DEFAULT 'Phase A',
    percentage REAL NOT NULL DEFAULT 0.0,
    quantity_per_unit REAL NOT NULL DEFAULT 0.0,
    unit TEXT NOT NULL DEFAULT 'g',
    unit_cost REAL NOT NULL DEFAULT 0.0,
    supplier TEXT,
    notes TEXT,
    sort_order INTEGER DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (formulation_id) REFERENCES product_formulations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fi_formulation ON formulation_ingredients(formulation_id);
CREATE INDEX IF NOT EXISTS idx_fi_material_code ON formulation_ingredients(material_code);

-- Order Material Conversions (Calculated Bill of Materials per Purchase Order)
CREATE TABLE IF NOT EXISTS order_material_conversions (
    id TEXT PRIMARY KEY,
    po_id TEXT NOT NULL,
    po_item_id TEXT,
    product_id TEXT NOT NULL,
    formula_code TEXT,
    material_code TEXT NOT NULL,
    material_name TEXT NOT NULL,
    phase TEXT DEFAULT 'Phase A',
    percentage REAL DEFAULT 0.0,
    unit_quantity REAL NOT NULL DEFAULT 0.0,
    total_quantity REAL NOT NULL DEFAULT 0.0,
    unit TEXT NOT NULL DEFAULT 'g',
    unit_cost REAL NOT NULL DEFAULT 0.0,
    total_cost REAL NOT NULL DEFAULT 0.0,
    status TEXT NOT NULL DEFAULT 'ALLOCATED',
    converted_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    FOREIGN KEY (po_item_id) REFERENCES purchase_order_items(id) ON DELETE CASCADE,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_omc_po ON order_material_conversions(po_id);
CREATE INDEX IF NOT EXISTS idx_omc_product ON order_material_conversions(product_id);
CREATE INDEX IF NOT EXISTS idx_omc_material ON order_material_conversions(material_code);

-- API Keys Table (Developer REST API v1)
CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    client_id TEXT,
    user_id TEXT NOT NULL,
    scopes TEXT NOT NULL DEFAULT '["orders:read","products:read"]',
    rate_limit_rpm INTEGER NOT NULL DEFAULT 120,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
    last_used_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
CREATE INDEX IF NOT EXISTS idx_api_keys_client ON api_keys(client_id);

-- Webhooks Table
CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    api_key_id TEXT,
    url TEXT NOT NULL,
    events TEXT NOT NULL DEFAULT '["*"]',
    secret TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (api_key_id) REFERENCES api_keys(id) ON DELETE CASCADE
);

-- Cheque Payables & COO Approval Table
CREATE TABLE IF NOT EXISTS cheque_payables (
    id TEXT PRIMARY KEY,
    request_number TEXT UNIQUE NOT NULL,
    payee_name TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    cheque_date TEXT NOT NULL,
    bank_name TEXT NOT NULL,
    bank_account_number TEXT,
    bank_account_id TEXT,
    cheque_number TEXT,
    category TEXT NOT NULL,
    purpose TEXT NOT NULL,
    company_name TEXT,
    payable_category TEXT DEFAULT 'Trade payable',
    invoice_number TEXT,
    invoice_date TEXT,
    terms TEXT DEFAULT 'Net 30',
    due_date TEXT,
    control_number TEXT,
    line_items TEXT,
    comments TEXT,
    invoice_reference TEXT,
    attachment_url TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING_COO_APPROVAL' CHECK (status IN ('PENDING_COO_APPROVAL', 'CONFIRMED', 'ISSUED', 'CLEARED', 'REJECTED', 'VOIDED')),
    cleared_at TEXT,
    requested_by TEXT NOT NULL,
    requested_by_name TEXT NOT NULL,
    coo_decision TEXT,
    coo_confirmed_by TEXT,
    coo_confirmed_at TEXT,
    coo_notes TEXT,
    api_key_used TEXT DEFAULT 'nkb_inv_live_6ae6965c1ca61aef54939d6b1ecfac1b',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (requested_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_payables_status ON cheque_payables(status);
CREATE INDEX IF NOT EXISTS idx_payables_category ON cheque_payables(category);
CREATE INDEX IF NOT EXISTS idx_payables_date ON cheque_payables(cheque_date);

-- Payable Companies Table
CREATE TABLE IF NOT EXISTS payable_companies (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Payable Categories Table
CREATE TABLE IF NOT EXISTS payable_categories (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Company Bank Accounts Table
CREATE TABLE IF NOT EXISTS bank_accounts (
    id TEXT PRIMARY KEY,
    bank_name TEXT NOT NULL,
    account_number TEXT NOT NULL,
    account_name TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'Checking',
    current_balance REAL NOT NULL DEFAULT 0.0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_ba_bank ON bank_accounts(bank_name);

-- Client Payment Submissions Table
CREATE TABLE IF NOT EXISTS client_payment_submissions (
    id TEXT PRIMARY KEY,
    submission_number TEXT UNIQUE NOT NULL,
    invoice_id TEXT NOT NULL,
    client_id TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    payment_method TEXT NOT NULL,
    bank_name TEXT,
    check_number TEXT,
    check_date TEXT,
    reference_number TEXT,
    attachment_url TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
    reviewed_by TEXT,
    reviewed_at TEXT,
    rejection_reason TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id),
    FOREIGN KEY (client_id) REFERENCES clients(id),
    FOREIGN KEY (reviewed_by) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_cps_status ON client_payment_submissions(status);
CREATE INDEX IF NOT EXISTS idx_cps_invoice ON client_payment_submissions(invoice_id);
CREATE INDEX IF NOT EXISTS idx_cps_client ON client_payment_submissions(client_id);

-- Warehouse Raw Materials Inventory Table
CREATE TABLE IF NOT EXISTS raw_materials_inventory (
    id TEXT PRIMARY KEY,
    material_code TEXT UNIQUE NOT NULL,
    material_name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Active Ingredients',
    supplier TEXT,
    current_stock REAL NOT NULL DEFAULT 0.0,
    unit TEXT NOT NULL DEFAULT 'kg',
    minimum_stock_level REAL NOT NULL DEFAULT 10.0,
    unit_cost REAL NOT NULL DEFAULT 0.0,
    location TEXT DEFAULT 'Warehouse Zone A',
    batch_lot_number TEXT,
    expiry_date TEXT,
    status TEXT NOT NULL DEFAULT 'IN_STOCK',
    notes TEXT,
    updated_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_rmi_code ON raw_materials_inventory(material_code);
CREATE INDEX IF NOT EXISTS idx_rmi_category ON raw_materials_inventory(category);
CREATE INDEX IF NOT EXISTS idx_rmi_status ON raw_materials_inventory(status);

-- Delivery Receipts Historical Archive (From Excel: DELIVERY RECEIPTS AS OF August 2026 Updated.xlsx)
CREATE TABLE IF NOT EXISTS delivery_receipts_archive (
    id TEXT PRIMARY KEY,
    dr_number_int INTEGER DEFAULT 0,
    dr_number TEXT NOT NULL,
    sheet_name TEXT,
    po_number TEXT,
    so_number TEXT,
    delivery_date TEXT,
    bill_to TEXT,
    total_quantity REAL DEFAULT 0,
    note TEXT,
    prepared_by TEXT,
    qc_approved TEXT,
    delivered_by TEXT,
    received_by TEXT,
    line_items TEXT,
    status TEXT DEFAULT 'COMPLETED',
    source TEXT DEFAULT 'EXCEL_AUGUST_2026',
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_dra_dr_num_int ON delivery_receipts_archive(dr_number_int DESC);
CREATE INDEX IF NOT EXISTS idx_dra_date ON delivery_receipts_archive(delivery_date DESC);
CREATE INDEX IF NOT EXISTS idx_dra_bill_to ON delivery_receipts_archive(bill_to);

-- Initial Executive Super Admin Account (Email: admin@nkbmanufacturing.com | Password: Admin123!)
INSERT OR REPLACE INTO users (id, name, email, password_hash, plain_password, role, is_active) VALUES
('a0000000-0000-0000-0000-000000000001', 'Executive Admin', 'admin@nkbmanufacturing.com', '$2b$10$jny3GQXy8GwL8vkYVtV4EeTH2QDo8tfg6hJO/vbpG3Xrwakfqgx2G', 'Admin123!', 'SUPER_ADMIN', 1);


