-- =====================================================================
-- NKB MANUFACTURING & TRADING - MYSQL / PHPMYADMIN PRODUCTION SCHEMA
-- Database: u335953510_client_db
-- Target: MySQL 8.0+ / MariaDB 10.4+ / Hostinger phpMyAdmin
-- =====================================================================

SET FOREIGN_KEY_CHECKS = 0;

-- 1. Document Sequence Counters
CREATE TABLE IF NOT EXISTS document_sequences (
    doc_type VARCHAR(10) NOT NULL PRIMARY KEY,
    current_year INT NOT NULL,
    last_sequence INT NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Clients Table
CREATE TABLE IF NOT EXISTS clients (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    company_name VARCHAR(255) NOT NULL,
    contact_person VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    phone VARCHAR(50) NOT NULL,
    telegram_chat_id VARCHAR(100) NULL,
    telegram_username VARCHAR(100) NULL,
    address TEXT NOT NULL,
    tin VARCHAR(50) NULL,
    is_vyuceutical_ops TINYINT(1) NOT NULL DEFAULT 0,
    default_billing_policy ENUM('ACTUAL_DELIVERY', 'FIXED_PO_BUFFER') NOT NULL DEFAULT 'ACTUAL_DELIVERY',
    default_tolerance_percent DECIMAL(5,2) NOT NULL DEFAULT 10.00,
    credit_limit DECIMAL(14,2) NOT NULL DEFAULT 500000.00,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Users Table
CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    plain_password VARCHAR(255) NULL,
    role ENUM('SUPER_ADMIN', 'IT_ADMIN', 'ADMIN', 'CEO', 'QC', 'PURCHASING', 'PRODUCTION', 'WAREHOUSE', 'ACCOUNTING', 'INVENTORY', 'CLIENT') NOT NULL,
    client_id VARCHAR(36) NULL,
    phone VARCHAR(50) NULL,
    whatsapp_number VARCHAR(50) NULL,
    telegram_chat_id VARCHAR(100) NULL,
    telegram_username VARCHAR(100) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_users_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3b. Employees Roster Table
CREATE TABLE IF NOT EXISTS employees (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    employee_id VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    department VARCHAR(100) NULL,
    credit_limit DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    current_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    barcode_number VARCHAR(100) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Products Table
CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    sku VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    size VARCHAR(50) NULL DEFAULT NULL,
    category VARCHAR(100) NOT NULL DEFAULT 'Cosmetics',
    description TEXT NULL,
    unit VARCHAR(20) NOT NULL DEFAULT 'pcs',
    default_price DECIMAL(12,2) NOT NULL,
    formula_code VARCHAR(100) NULL,
    shelf_life_months INT NOT NULL DEFAULT 24,
    current_stock INT NOT NULL DEFAULT 0,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4b. Order Categories with Color Coding
CREATE TABLE IF NOT EXISTS order_categories (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    color VARCHAR(20) NOT NULL DEFAULT '#8b5cf6',
    description TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_order_cat_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Client-Specific Product Catalog & Pricing
CREATE TABLE IF NOT EXISTS client_product_prices (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    client_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    custom_name VARCHAR(255) NULL,
    custom_price DECIMAL(12,2) NOT NULL,
    custom_sku VARCHAR(50) NULL,
    custom_formula_code VARCHAR(100) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uk_client_product (client_id, product_id),
    CONSTRAINT fk_cpp_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
    CONSTRAINT fk_cpp_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Purchase Orders (PO)
CREATE TABLE IF NOT EXISTS purchase_orders (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    po_number VARCHAR(50) NOT NULL UNIQUE,
    so_number VARCHAR(50) NULL,
    customer_po_number VARCHAR(100) NULL,
    client_id VARCHAR(36) NOT NULL,
    po_date DATE NOT NULL,
    expected_delivery_date DATE NULL,
    tolerance_percent DECIMAL(5,2) NOT NULL DEFAULT 10.00,
    billing_policy ENUM('ACTUAL_DELIVERY', 'FIXED_PO_BUFFER') NOT NULL DEFAULT 'ACTUAL_DELIVERY',
    status ENUM('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'IN_PRODUCTION', 'PARTIALLY_DELIVERED', 'COMPLETED', 'CANCELLED', 'VOIDED') NOT NULL DEFAULT 'PENDING_APPROVAL',
    category VARCHAR(100) NULL,
    category_color VARCHAR(20) NULL,
    notes TEXT NULL,
    form_of_payment VARCHAR(255) NULL DEFAULT 'COD / Bank Transfer',
    subtotal DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    tax_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    tax_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    grand_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    accounting_confirmed TINYINT(1) NOT NULL DEFAULT 0,
    accounting_confirmed_at DATETIME NULL,
    accounting_confirmed_by VARCHAR(36) NULL,
    inventory_confirmed TINYINT(1) NOT NULL DEFAULT 0,
    inventory_confirmed_at DATETIME NULL,
    inventory_confirmed_by VARCHAR(36) NULL,
    raw_materials_status VARCHAR(50) NOT NULL DEFAULT 'PENDING_CHECK',
    formulation_converted TINYINT(1) NOT NULL DEFAULT 0,
    formulation_converted_at DATETIME NULL,
    created_by VARCHAR(36) NOT NULL,
    approved_by VARCHAR(36) NULL,
    approved_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_po_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    CONSTRAINT fk_po_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Purchase Order Items
CREATE TABLE IF NOT EXISTS purchase_order_items (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    po_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    item_name VARCHAR(255) NULL,
    target_quantity INT NOT NULL,
    min_allowed_quantity INT NOT NULL,
    max_allowed_quantity INT NOT NULL,
    unit_price DECIMAL(12,2) NOT NULL,
    subtotal DECIMAL(14,2) NOT NULL,
    delivered_quantity INT NOT NULL DEFAULT 0,
    delivery_date VARCHAR(50) NULL,
    size VARCHAR(100) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_poi_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    CONSTRAINT fk_poi_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Job Orders (JO)
CREATE TABLE IF NOT EXISTS job_orders (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    jo_number VARCHAR(50) NOT NULL UNIQUE,
    po_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    target_quantity INT NOT NULL,
    scheduled_start_date DATE NULL,
    scheduled_end_date DATE NULL,
    assigned_team VARCHAR(100) DEFAULT 'Formulation & Bottling Team Alpha',
    status ENUM('PENDING', 'IN_PRODUCTION', 'COMPLETED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    notes TEXT NULL,
    created_by VARCHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_jo_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    CONSTRAINT fk_jo_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    CONSTRAINT fk_jo_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Production Batches
CREATE TABLE IF NOT EXISTS production_batches (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    batch_number VARCHAR(50) NOT NULL UNIQUE,
    jo_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    formula_code VARCHAR(100) NULL,
    production_date DATE NOT NULL,
    expiry_date DATE NOT NULL,
    target_quantity INT NOT NULL,
    actual_yield INT NOT NULL DEFAULT 0,
    variance_quantity INT NOT NULL DEFAULT 0,
    variance_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    status ENUM('PLANNED', 'MIXING', 'BOTTLING', 'QC_PASSED', 'EXCEPTION_REQUIRES_APPROVAL', 'APPROVED_FOR_DISPATCH', 'COMPLETED', 'REJECTED') NOT NULL DEFAULT 'PLANNED',
    compounding_operator VARCHAR(255) NULL,
    bottling_lead VARCHAR(255) NULL,
    qc_inspector VARCHAR(255) NULL,
    line_assignment VARCHAR(100) NULL,
    qc_notes TEXT NULL,
    qc_passed_by VARCHAR(36) NULL,
    qc_passed_at DATETIME NULL,
    created_by VARCHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_batch_jo FOREIGN KEY (jo_id) REFERENCES job_orders(id) ON DELETE RESTRICT,
    CONSTRAINT fk_batch_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    CONSTRAINT fk_batch_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Batch Yield Logs
CREATE TABLE IF NOT EXISTS batch_yields (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    batch_id VARCHAR(36) NOT NULL,
    recorded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    target_quantity INT NOT NULL,
    actual_yield INT NOT NULL,
    variance_quantity INT NOT NULL,
    variance_percent DECIMAL(5,2) NOT NULL,
    logged_by VARCHAR(36) NOT NULL,
    notes TEXT NULL,
    CONSTRAINT fk_by_batch FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
    CONSTRAINT fk_by_logged_by FOREIGN KEY (logged_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 11. Overrun Approvals
CREATE TABLE IF NOT EXISTS overrun_approvals (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    batch_id VARCHAR(36) NOT NULL,
    po_id VARCHAR(36) NOT NULL,
    target_quantity INT NOT NULL,
    actual_yield INT NOT NULL,
    max_tolerance_quantity INT NOT NULL,
    excess_quantity INT NOT NULL,
    approved_quantity INT NOT NULL,
    reason TEXT NOT NULL,
    notes TEXT NULL,
    status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'APPROVED',
    approved_by VARCHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_oa_batch FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE CASCADE,
    CONSTRAINT fk_oa_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    CONSTRAINT fk_oa_approved_by FOREIGN KEY (approved_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 12. Delivery Receipts (DR)
CREATE TABLE IF NOT EXISTS delivery_receipts (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    dr_number VARCHAR(50) NOT NULL UNIQUE,
    client_id VARCHAR(36) NOT NULL,
    po_id VARCHAR(36) NOT NULL,
    jo_id VARCHAR(36) NULL,
    delivery_date DATE NOT NULL,
    driver_name VARCHAR(100) NULL,
    vehicle_plate VARCHAR(50) NULL,
    status ENUM('DRAFT', 'DISPATCHED', 'PENDING_CLIENT_ACCEPTANCE', 'ACCEPTED', 'INVOICED', 'REJECTED', 'CANCELLED') NOT NULL DEFAULT 'DRAFT',
    notes TEXT NULL,
    dispatched_by VARCHAR(36) NULL,
    dispatched_at DATETIME NULL,
    telegram_notified_at DATETIME NULL,
    whatsapp_notified_at DATETIME NULL,
    sms_notified_at DATETIME NULL,
    dispatch_message TEXT NULL,
    created_by VARCHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_dr_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    CONSTRAINT fk_dr_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    CONSTRAINT fk_dr_jo FOREIGN KEY (jo_id) REFERENCES job_orders(id) ON DELETE SET NULL,
    CONSTRAINT fk_dr_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13. Delivery Items
CREATE TABLE IF NOT EXISTS delivery_items (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    dr_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    batch_id VARCHAR(36) NOT NULL,
    delivered_quantity INT NOT NULL,
    accepted_quantity INT NOT NULL DEFAULT 0,
    rejected_quantity INT NOT NULL DEFAULT 0,
    unit_price DECIMAL(12,2) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_di_dr FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE CASCADE,
    CONSTRAINT fk_di_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    CONSTRAINT fk_di_batch FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 14. DR Acceptances (Digital Signatures)
CREATE TABLE IF NOT EXISTS dr_acceptances (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    dr_id VARCHAR(36) NOT NULL UNIQUE,
    client_user_id VARCHAR(36) NOT NULL,
    signer_name VARCHAR(255) NOT NULL,
    signer_title VARCHAR(100) NULL,
    signature_data LONGTEXT NULL,
    signature_type ENUM('DRAWN', 'TYPED') NOT NULL DEFAULT 'DRAWN',
    total_delivered_quantity INT NOT NULL,
    total_accepted_quantity INT NOT NULL,
    total_rejected_quantity INT NOT NULL DEFAULT 0,
    acceptance_notes TEXT NULL,
    ip_address VARCHAR(100) NULL,
    user_agent TEXT NULL,
    accepted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_dra_dr FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE CASCADE,
    CONSTRAINT fk_dra_user FOREIGN KEY (client_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 15. Returns / Rejections Table
CREATE TABLE IF NOT EXISTS returns (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    dr_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    batch_id VARCHAR(36) NOT NULL,
    rejected_quantity INT NOT NULL,
    reason TEXT NOT NULL,
    notes TEXT NULL,
    status ENUM('LOGGED', 'REPLACED', 'CREDITED', 'DISPOSED') NOT NULL DEFAULT 'LOGGED',
    created_by VARCHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_ret_dr FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE CASCADE,
    CONSTRAINT fk_ret_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    CONSTRAINT fk_ret_batch FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE RESTRICT,
    CONSTRAINT fk_ret_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 16. Sales Invoices (SI)
CREATE TABLE IF NOT EXISTS sales_invoices (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    invoice_number VARCHAR(50) NOT NULL UNIQUE,
    client_id VARCHAR(36) NOT NULL,
    dr_id VARCHAR(36) NOT NULL UNIQUE,
    po_id VARCHAR(36) NOT NULL,
    invoice_date DATE NOT NULL,
    due_date DATE NOT NULL,
    billing_policy ENUM('ACTUAL_DELIVERY', 'FIXED_PO_BUFFER') NOT NULL DEFAULT 'ACTUAL_DELIVERY',
    subtotal DECIMAL(14,2) NOT NULL,
    tax_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    tax_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    discount_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    total_amount DECIMAL(14,2) NOT NULL,
    paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
    balance_due DECIMAL(14,2) NOT NULL,
    status ENUM('UNPAID', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID') NOT NULL DEFAULT 'UNPAID',
    notes TEXT NULL,
    created_by VARCHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_si_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    CONSTRAINT fk_si_dr FOREIGN KEY (dr_id) REFERENCES delivery_receipts(id) ON DELETE RESTRICT,
    CONSTRAINT fk_si_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT,
    CONSTRAINT fk_si_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 17. Invoice Items
CREATE TABLE IF NOT EXISTS invoice_items (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    invoice_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    batch_id VARCHAR(36) NULL,
    po_quantity INT NOT NULL,
    delivered_quantity INT NOT NULL,
    accepted_quantity INT NOT NULL,
    billable_quantity INT NOT NULL,
    unit_price DECIMAL(12,2) NOT NULL,
    line_total DECIMAL(14,2) NOT NULL,
    is_overrun TINYINT(1) NOT NULL DEFAULT 0,
    overrun_quantity INT NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_ii_invoice FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE CASCADE,
    CONSTRAINT fk_ii_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    CONSTRAINT fk_ii_batch FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 18. Payments
CREATE TABLE IF NOT EXISTS payments (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    payment_number VARCHAR(50) NOT NULL UNIQUE,
    invoice_id VARCHAR(36) NOT NULL,
    client_id VARCHAR(36) NOT NULL,
    payment_date DATE NOT NULL,
    amount DECIMAL(14,2) NOT NULL,
    payment_method ENUM('BANK_TRANSFER', 'CHECK', 'CASH', 'GCASH', 'ONLINE_BANKING') NOT NULL,
    reference_number VARCHAR(100) NOT NULL,
    notes TEXT NULL,
    recorded_by VARCHAR(36) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_pay_invoice FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE RESTRICT,
    CONSTRAINT fk_pay_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    CONSTRAINT fk_pay_recorded_by FOREIGN KEY (recorded_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 19. Client Reserved Buffer Stock
CREATE TABLE IF NOT EXISTS client_buffer_stock (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    client_id VARCHAR(36) NOT NULL,
    product_id VARCHAR(36) NOT NULL,
    source_batch_id VARCHAR(36) NOT NULL,
    source_po_id VARCHAR(36) NOT NULL,
    source_dr_id VARCHAR(36) NULL,
    initial_quantity INT NOT NULL,
    quantity_released INT NOT NULL DEFAULT 0,
    quantity_remaining INT NOT NULL,
    date_reserved DATE NOT NULL,
    expiry_date DATE NULL,
    status ENUM('AVAILABLE', 'RESERVED', 'PARTIALLY_RELEASED', 'RELEASED', 'CONSUMED', 'EXPIRED') NOT NULL DEFAULT 'AVAILABLE',
    notes TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_cbs_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
    CONSTRAINT fk_cbs_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    CONSTRAINT fk_cbs_batch FOREIGN KEY (source_batch_id) REFERENCES production_batches(id) ON DELETE RESTRICT,
    CONSTRAINT fk_cbs_po FOREIGN KEY (source_po_id) REFERENCES purchase_orders(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 20. Inventory Movements
CREATE TABLE IF NOT EXISTS inventory_movements (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    product_id VARCHAR(36) NOT NULL,
    batch_id VARCHAR(36) NULL,
    movement_type ENUM('PRODUCTION_OUTPUT', 'DELIVERY', 'RETURN', 'BUFFER_RESERVATION', 'BUFFER_RELEASE', 'ADJUSTMENT') NOT NULL,
    quantity INT NOT NULL,
    balance_after INT NOT NULL,
    reference_type VARCHAR(50) NOT NULL,
    reference_id VARCHAR(36) NOT NULL,
    notes TEXT NULL,
    created_by VARCHAR(36) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_im_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    CONSTRAINT fk_im_batch FOREIGN KEY (batch_id) REFERENCES production_batches(id) ON DELETE SET NULL,
    CONSTRAINT fk_im_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 21. Supply Requests Table (Purchasing Department requisitions from Inventory)
CREATE TABLE IF NOT EXISTS supply_requests (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    po_id VARCHAR(36) NOT NULL,
    requested_by VARCHAR(36) NOT NULL,
    department VARCHAR(100) NOT NULL DEFAULT 'Purchasing Department',
    materials_needed TEXT NOT NULL,
    urgency VARCHAR(50) NOT NULL DEFAULT 'NORMAL',
    target_date VARCHAR(50) NULL,
    notes TEXT NULL,
    bom_items TEXT NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'SUBMITTED',
    qc_status VARCHAR(50) NULL,
    qc_notes TEXT NULL,
    qc_inspected_by VARCHAR(36) NULL,
    qc_inspected_at DATETIME NULL,
    purchasing_response VARCHAR(50) NULL,
    purchasing_response_notes TEXT NULL,
    purchasing_responded_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_sr_po (po_id),
    CONSTRAINT fk_sr_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    CONSTRAINT fk_sr_user FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 22. Chat System Messages Table
CREATE TABLE IF NOT EXISTS chat_messages (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    sender_id VARCHAR(36) NOT NULL,
    receiver_id VARCHAR(36) NULL,
    channel_type VARCHAR(50) NOT NULL DEFAULT 'DIRECT',
    target_role VARCHAR(50) NULL,
    message TEXT NOT NULL,
    is_support TINYINT(1) NOT NULL DEFAULT 0,
    is_read TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_cm_sender (sender_id),
    INDEX idx_cm_receiver (receiver_id),
    INDEX idx_cm_channel (channel_type),
    INDEX idx_cm_created (created_at),
    CONSTRAINT fk_cm_sender FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 23. Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    user_id VARCHAR(36) NULL,
    user_name VARCHAR(255) NULL,
    user_role VARCHAR(50) NULL,
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(100) NOT NULL,
    entity_id VARCHAR(36) NOT NULL,
    details TEXT NULL,
    ip_address VARCHAR(100) NULL,
    timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 24. Product Chemical Formulations Table (Confidential R&D / BOM)
CREATE TABLE IF NOT EXISTS product_formulations (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    product_id VARCHAR(36) NOT NULL,
    formula_code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    base_dose_qty DECIMAL(10,2) NOT NULL DEFAULT 1.00,
    base_unit VARCHAR(50) NOT NULL DEFAULT 'pcs',
    instructions TEXT NULL,
    is_confidential TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_pf_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    INDEX idx_pf_product (product_id),
    INDEX idx_pf_formula_code (formula_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 25. Formulation Ingredients (BOM Items)
CREATE TABLE IF NOT EXISTS formulation_ingredients (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    formulation_id VARCHAR(36) NOT NULL,
    material_code VARCHAR(100) NOT NULL,
    material_name VARCHAR(255) NOT NULL,
    phase VARCHAR(50) NOT NULL DEFAULT 'Phase A',
    percentage DECIMAL(6,3) NOT NULL DEFAULT 0.000,
    quantity_per_unit DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
    unit VARCHAR(50) NOT NULL DEFAULT 'g',
    notes TEXT NULL,
    sort_order INT DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_fi_formulation FOREIGN KEY (formulation_id) REFERENCES product_formulations(id) ON DELETE CASCADE,
    INDEX idx_fi_formulation (formulation_id),
    INDEX idx_fi_material_code (material_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 26. Order Material Conversions
CREATE TABLE IF NOT EXISTS order_material_conversions (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    po_id VARCHAR(36) NOT NULL,
    po_item_id VARCHAR(36) NULL,
    product_id VARCHAR(36) NOT NULL,
    formula_code VARCHAR(100) NULL,
    material_code VARCHAR(100) NOT NULL,
    material_name VARCHAR(255) NOT NULL,
    phase VARCHAR(50) NULL DEFAULT 'Phase A',
    percentage DECIMAL(6,3) NULL DEFAULT 0.000,
    unit_quantity DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
    total_quantity DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
    unit VARCHAR(50) NOT NULL DEFAULT 'g',
    status VARCHAR(50) NOT NULL DEFAULT 'ALLOCATED',
    converted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_omc_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
    CONSTRAINT fk_omc_po_item FOREIGN KEY (po_item_id) REFERENCES purchase_order_items(id) ON DELETE CASCADE,
    CONSTRAINT fk_omc_product FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
    INDEX idx_omc_po (po_id),
    INDEX idx_omc_product (product_id),
    INDEX idx_omc_material (material_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 27. Insert Document Sequences
INSERT INTO document_sequences (doc_type, current_year, last_sequence) VALUES 
('PO', YEAR(CURRENT_DATE), 0),
('JO', YEAR(CURRENT_DATE), 0),
('BAT', YEAR(CURRENT_DATE), 0),
('DR', YEAR(CURRENT_DATE), 0),
('SI', YEAR(CURRENT_DATE), 0),
('PAY', YEAR(CURRENT_DATE), 0)
ON DUPLICATE KEY UPDATE current_year = VALUES(current_year);

-- 28. API Keys Table
CREATE TABLE IF NOT EXISTS api_keys (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    key_prefix VARCHAR(32) NOT NULL,
    key_hash VARCHAR(64) NOT NULL UNIQUE,
    client_id VARCHAR(36) NULL,
    user_id VARCHAR(36) NOT NULL,
    scopes TEXT NOT NULL,
    rate_limit_rpm INT NOT NULL DEFAULT 120,
    status ENUM('ACTIVE', 'REVOKED', 'EXPIRED') NOT NULL DEFAULT 'ACTIVE',
    last_used_at DATETIME NULL,
    expires_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_api_keys_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
    CONSTRAINT fk_api_keys_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    INDEX idx_api_keys_hash (key_hash),
    INDEX idx_api_keys_client (client_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 29. Webhooks Table
CREATE TABLE IF NOT EXISTS webhooks (
    id VARCHAR(36) NOT NULL PRIMARY KEY,
    api_key_id VARCHAR(36) NULL,
    url VARCHAR(500) NOT NULL,
    events TEXT NOT NULL,
    secret VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_webhooks_key FOREIGN KEY (api_key_id) REFERENCES api_keys(id) ON DELETE CASCADE,
    INDEX idx_webhooks_key (api_key_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 30. Cheque Payables & Requisitions
CREATE TABLE IF NOT EXISTS cheque_payables (
    id VARCHAR(36) PRIMARY KEY,
    request_number VARCHAR(50) UNIQUE NOT NULL,
    payee_name VARCHAR(255) NOT NULL,
    amount DECIMAL(14,4) NOT NULL,
    cheque_date VARCHAR(50) NOT NULL,
    bank_name VARCHAR(100) NOT NULL,
    bank_account_number VARCHAR(100) NULL,
    bank_account_id VARCHAR(36) NULL,
    cheque_number VARCHAR(100) NULL,
    category VARCHAR(100) NOT NULL,
    purpose TEXT NOT NULL,
    company_name VARCHAR(255) NULL,
    payable_category VARCHAR(100) DEFAULT 'Trade payable',
    invoice_number VARCHAR(100) NULL,
    invoice_date VARCHAR(50) NULL,
    terms VARCHAR(50) DEFAULT 'Net 30',
    due_date VARCHAR(50) NULL,
    control_number VARCHAR(100) NULL,
    line_items LONGTEXT NULL,
    comments TEXT NULL,
    invoice_reference VARCHAR(100) NULL,
    attachment_url TEXT NULL,
    status ENUM('PENDING_COO_APPROVAL', 'CONFIRMED', 'ISSUED', 'CLEARED', 'REJECTED', 'VOIDED') NOT NULL DEFAULT 'PENDING_COO_APPROVAL',
    cleared_at VARCHAR(50) NULL,
    requested_by VARCHAR(36) NOT NULL,
    requested_by_name VARCHAR(255) NOT NULL,
    coo_decision VARCHAR(50) NULL,
    coo_confirmed_by VARCHAR(255) NULL,
    coo_confirmed_at VARCHAR(50) NULL,
    coo_notes TEXT NULL,
    api_key_used VARCHAR(100) DEFAULT 'nkb_inv_live_6ae6965c1ca61aef54939d6b1ecfac1b',
    is_imported INT NOT NULL DEFAULT 0,
    import_batch_id VARCHAR(100) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_payables_status (status),
    INDEX idx_payables_category (category),
    INDEX idx_payables_date (cheque_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 31. Payable Companies
CREATE TABLE IF NOT EXISTS payable_companies (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(255) UNIQUE NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 32. Payable Categories
CREATE TABLE IF NOT EXISTS payable_categories (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(255) UNIQUE NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 33. Payable Vendors Table
CREATE TABLE IF NOT EXISTS payable_vendors (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(255) UNIQUE NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 34. Product Categories Table
CREATE TABLE IF NOT EXISTS product_categories (
    id VARCHAR(36) PRIMARY KEY,
    name VARCHAR(255) UNIQUE NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 35. Company Bank Accounts Table
CREATE TABLE IF NOT EXISTS bank_accounts (
    id VARCHAR(36) PRIMARY KEY,
    bank_name VARCHAR(100) NOT NULL,
    account_number VARCHAR(100) NOT NULL,
    account_name VARCHAR(255) NOT NULL,
    account_type VARCHAR(50) DEFAULT 'Checking',
    current_balance DECIMAL(14,4) NOT NULL DEFAULT 0.00,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_ba_bank (bank_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 36. Client Payment Submissions Table
CREATE TABLE IF NOT EXISTS client_payment_submissions (
    id VARCHAR(36) PRIMARY KEY,
    submission_number VARCHAR(50) UNIQUE NOT NULL,
    invoice_id VARCHAR(36) NOT NULL,
    client_id VARCHAR(36) NOT NULL,
    amount DECIMAL(14,4) NOT NULL,
    payment_method VARCHAR(50) NOT NULL,
    bank_name VARCHAR(100) NULL,
    check_number VARCHAR(100) NULL,
    check_date VARCHAR(50) NULL,
    reference_number VARCHAR(100) NULL,
    attachment_url TEXT NULL,
    notes TEXT NULL,
    status ENUM('PENDING_REVIEW', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING_REVIEW',
    reviewed_by VARCHAR(36) NULL,
    reviewed_at VARCHAR(50) NULL,
    rejection_reason TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_cps_status (status),
    INDEX idx_cps_invoice (invoice_id),
    INDEX idx_cps_client (client_id),
    CONSTRAINT fk_cps_invoice FOREIGN KEY (invoice_id) REFERENCES sales_invoices(id) ON DELETE RESTRICT,
    CONSTRAINT fk_cps_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 37. Warehouse Raw Materials Inventory Table
CREATE TABLE IF NOT EXISTS raw_materials_inventory (
    id VARCHAR(36) PRIMARY KEY,
    material_code VARCHAR(100) UNIQUE NOT NULL,
    material_name VARCHAR(255) NOT NULL,
    category VARCHAR(100) NOT NULL DEFAULT 'Active Ingredients',
    supplier VARCHAR(255) NULL,
    current_stock DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
    unit VARCHAR(50) NOT NULL DEFAULT 'kg',
    minimum_stock_level DECIMAL(14,4) NOT NULL DEFAULT 10.0000,
    unit_cost DECIMAL(14,4) NOT NULL DEFAULT 0.0000,
    location VARCHAR(100) DEFAULT 'Warehouse Zone A',
    batch_lot_number VARCHAR(100) NULL,
    expiry_date VARCHAR(50) NULL,
    status VARCHAR(50) NOT NULL DEFAULT 'IN_STOCK',
    is_fast_moving TINYINT(1) DEFAULT 0,
    issuance_count INT DEFAULT 0,
    notes TEXT NULL,
    updated_by VARCHAR(36) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_rmi_code (material_code),
    INDEX idx_rmi_category (category),
    INDEX idx_rmi_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 38. Delivery Receipts Historical Archive (From Excel: DELIVERY RECEIPTS AS OF August 2026 Updated.xlsx)
CREATE TABLE IF NOT EXISTS delivery_receipts_archive (
    id VARCHAR(100) PRIMARY KEY,
    dr_number_int INT DEFAULT 0,
    dr_number VARCHAR(100) NOT NULL,
    sheet_name VARCHAR(255) NULL,
    po_number VARCHAR(100) NULL,
    so_number VARCHAR(100) NULL,
    delivery_date VARCHAR(50) NULL,
    bill_to VARCHAR(255) NULL,
    total_quantity DECIMAL(14,2) DEFAULT 0.00,
    note TEXT NULL,
    prepared_by VARCHAR(100) NULL,
    qc_approved VARCHAR(100) NULL,
    delivered_by VARCHAR(100) NULL,
    received_by VARCHAR(100) NULL,
    line_items LONGTEXT NULL,
    status VARCHAR(50) DEFAULT 'COMPLETED',
    source VARCHAR(50) DEFAULT 'EXCEL_AUGUST_2026',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_dra_dr_num_int (dr_number_int),
    INDEX idx_dra_date (delivery_date),
    INDEX idx_dra_bill_to (bill_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 39. Insert Initial Root Super Admin Account (Password: Admin123!)
INSERT INTO users (id, name, email, password_hash, plain_password, role, is_active) VALUES
('a0000000-0000-0000-0000-000000000001', 'Executive Admin', 'admin@nkbmanufacturing.com', '$2b$10$jny3GQXy8GwL8vkYVtV4EeTH2QDo8tfg6hJO/vbpG3Xrwakfqgx2G', 'Admin123!', 'SUPER_ADMIN', 1)
ON DUPLICATE KEY UPDATE email = VALUES(email), password_hash = VALUES(password_hash), plain_password = VALUES(plain_password), updated_at = CURRENT_TIMESTAMP;

SET FOREIGN_KEY_CHECKS = 1;

