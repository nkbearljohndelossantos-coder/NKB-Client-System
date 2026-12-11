/**
 * NKB Manufacturing & Trading - Client Portal Script
 */

let clientProducts = [];
let selectedProductId = null;
let signaturePad = null;

let pendingGuestOrder = null;

document.addEventListener('DOMContentLoaded', async () => {
    await NKB.init();

    // Operators are strictly restricted to the operational interface (/admin.html)
    if (NKB.user && ['PRODUCTION', 'WAREHOUSE', 'QC', 'INVENTORY', 'PURCHASING'].includes(NKB.user.role)) {
        window.location.replace('/admin.html');
        return;
    }

    const isGuest = !NKB.user;
    setupGuestModeUI(isGuest);

    if (isGuest) {
        await loadClientProducts();
        switchClientTab('place-order');
        return;
    }

    if (NKB.user.companyName) {
        const titleEl = document.getElementById('client-welcome-title');
        if (titleEl) titleEl.textContent = `Welcome, ${NKB.user.companyName}`;
    }

    await loadClientProducts();
    switchClientTab('dashboard');
});

// Setup UI for Guest Mode vs Authenticated User
function setupGuestModeUI(isGuest) {
    const guestHeader = document.getElementById('guest-header-actions');
    const authHeader = document.getElementById('auth-header-actions');
    const guestNotice = document.getElementById('sidebar-guest-notice');
    const guestBanner = document.getElementById('client-guest-catalog-banner');
    const lockPills = document.querySelectorAll('.guest-lock-pill');
    const publicPills = document.querySelectorAll('.guest-public-pill');
    const companyOnlyNav = document.querySelectorAll('.company-only-nav');

    if (isGuest) {
        if (guestHeader) guestHeader.classList.remove('hidden');
        if (authHeader) authHeader.classList.add('hidden');
        if (guestNotice) guestNotice.classList.remove('hidden');
        if (guestBanner) guestBanner.classList.remove('hidden');
        lockPills.forEach(p => p.classList.remove('hidden'));
        publicPills.forEach(p => p.classList.remove('hidden'));
        companyOnlyNav.forEach(el => el.classList.add('hidden'));
    } else {
        if (guestHeader) guestHeader.classList.add('hidden');
        if (authHeader) authHeader.classList.remove('hidden');
        if (guestNotice) guestNotice.classList.add('hidden');
        if (guestBanner) guestBanner.classList.add('hidden');
        lockPills.forEach(p => p.classList.add('hidden'));
        publicPills.forEach(p => p.classList.add('hidden'));
        companyOnlyNav.forEach(el => el.classList.remove('hidden'));

        // Update nav company and user names
        const compEl = document.getElementById('nav-company-name');
        const userEl = document.getElementById('nav-user-name');
        if (compEl && NKB.user?.companyName) compEl.textContent = NKB.user.companyName;
        if (userEl && NKB.user?.name) userEl.textContent = NKB.user.name;
    }
}
window.setupGuestModeUI = setupGuestModeUI;

// Mobile Sidebar Drawer Toggle
function toggleClientMobileSidebar(show) {
    const sidebar = document.getElementById('client-sidebar');
    const backdrop = document.getElementById('client-sidebar-backdrop');
    if (!sidebar) return;
    const shouldOpen = (show !== undefined) ? !!show : !sidebar.classList.contains('sidebar-open');
    if (shouldOpen) {
        sidebar.classList.add('sidebar-open');
        if (backdrop) backdrop.classList.remove('hidden');
    } else {
        sidebar.classList.remove('sidebar-open');
        if (backdrop) backdrop.classList.add('hidden');
    }
}
window.toggleClientMobileSidebar = toggleClientMobileSidebar;

// Tab Switching with Guest Lock Guard
function switchClientTab(tabId) {
    toggleClientMobileSidebar(false);
    const isGuest = !NKB.user;

    const lockedView = document.getElementById('client-guest-locked-view');
    document.querySelectorAll('main > section').forEach(sec => sec.classList.add('hidden'));
    if (lockedView) lockedView.classList.add('hidden');

    document.querySelectorAll('.client-sidebar-btn').forEach(btn => {
        btn.classList.remove('bg-indigo-600', 'text-white', 'font-bold', 'shadow-md', 'shadow-indigo-600/30', 'bg-slate-800');
        btn.classList.add('text-slate-400');
    });

    const targetBtn = document.getElementById(`tab-btn-${tabId}`);
    if (targetBtn) {
        targetBtn.classList.add('bg-indigo-600', 'text-white', 'font-bold', 'shadow-md', 'shadow-indigo-600/30');
        targetBtn.classList.remove('text-slate-400');
    }

    // If guest clicks any protected corporate tab, display the locked screen
    if (isGuest && tabId !== 'place-order') {
        if (lockedView) lockedView.classList.remove('hidden');
        return;
    }

    const targetSec = document.getElementById(`client-view-${tabId}`);
    if (targetSec) targetSec.classList.remove('hidden');

    if (tabId === 'dashboard') loadClientDashboard();
    else if (tabId === 'place-order') renderProductCards();
    else if (tabId === 'my-orders') loadClientOrders();
    else if (tabId === 'tracking') loadClientTracking();
    else if (tabId === 'dr-acceptance') loadClientDeliveries();
    else if (tabId === 'invoices') loadClientInvoices();
    else if (tabId === 'buffer') switchClientTab('dashboard');
}
window.switchClientTab = switchClientTab;

// -------------------------------------------------------------
// 1. DASHBOARD
// -------------------------------------------------------------
async function loadClientDashboard() {
    const [kpiRes, ordersRes, drsRes] = await Promise.all([
        NKB.api('/api/reports/overview'),
        NKB.api('/api/orders'),
        NKB.api('/api/deliveries?status=PENDING_CLIENT_ACCEPTANCE')
    ]);

    if (kpiRes.success && kpiRes.data) {
        const d = kpiRes.data;
        const setElText = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        setElText('client-kpi-open-pos', NKB.formatNumber(d.openPOs));
        const clientExpected = d.openPOsValue != null ? d.openPOsValue : (d.expectedDeliveryAmount || 0);
        setElText('client-kpi-open-pos-sub', `${NKB.formatCurrency(clientExpected)} expected value →`);
        setElText('client-kpi-pending-drs', NKB.formatNumber(d.ongoingDeliveries != null ? d.ongoingDeliveries : d.pendingDRs));
        setElText('client-kpi-purchased-month', NKB.formatCurrency(d.purchasedThisMonth || 0));
        setElText('client-kpi-purchased-month-sub', `${NKB.formatCurrency(d.purchasedPaidThisMonth || 0)} paid this month`);
        setElText('client-kpi-unpaid-invoices', NKB.formatCurrency(d.outstandingBalance));
        setElText('client-kpi-buffer-units', `${NKB.formatNumber(d.availableBufferUnits)} pcs`);
    }

    // Pending DR Banner
    const banner = document.getElementById('client-pending-dr-banner');
    if (drsRes.success && drsRes.data && drsRes.data.length > 0) {
        banner.classList.remove('hidden');
    } else {
        banner.classList.add('hidden');
    }

    // Recent POs
    const tbody = document.getElementById('client-table-recent-pos');
    if (ordersRes.success && ordersRes.data && ordersRes.data.length > 0) {
        tbody.innerHTML = ordersRes.data.slice(0, 5).map(po => {
            const isVoided = po.status === 'VOIDED';
            const statusBorderColor = isVoided ? 'border-l-rose-500' :
                po.status === 'COMPLETED' ? 'border-l-emerald-600' :
                po.status === 'APPROVED' ? 'border-l-indigo-600' :
                po.status === 'IN_PRODUCTION' ? 'border-l-blue-600' :
                po.status === 'PARTIALLY_DELIVERED' ? 'border-l-purple-600' :
                (po.status === 'PENDING_APPROVAL' || po.status === 'DRAFT') ? 'border-l-amber-500' :
                'border-l-slate-400';

            return `
            <tr class="bg-white hover:bg-slate-50/90 transition shadow-xs rounded-2xl group ${isVoided ? 'opacity-60 bg-rose-50/20' : ''}">
                <td class="py-3.5 px-4 whitespace-nowrap rounded-l-2xl border-y border-l border-slate-200/90 border-l-4 ${statusBorderColor}">
                    <div class="text-[11px] text-slate-500 font-semibold leading-none mb-1">${NKB.formatDate(po.po_date)}</div>
                    <button type="button" onclick="openViewPOModal('${po.id}')" class="font-mono font-black text-indigo-600 hover:text-indigo-800 hover:underline text-left block text-sm tracking-tight" title="Click to view full PO details">
                        ${po.po_number}
                    </button>
                    ${po.is_revisioned === 1 ? `
                        <span class="px-1.5 py-0.2 rounded text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-300 inline-flex items-center gap-0.5 shadow-2xs" title="${po.revision_notes ? NKB.escapeHtml(po.revision_notes) : 'Revised Order'}">
                            <span>🔄</span> REV ${po.revision_count || 1}
                        </span>
                    ` : ''}
                    ${po.form_of_payment ? `
                        <div class="mt-1">
                            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 inline-flex items-center gap-1" title="Term of Payment: ${po.form_of_payment}">
                                💳 ${po.form_of_payment}
                            </span>
                        </div>
                    ` : ''}
                </td>
                <td class="py-3.5 px-4 whitespace-nowrap font-mono border-y border-slate-200/90">
                    <div class="font-extrabold text-slate-900">${NKB.formatCurrency(po.grand_total)}</div>
                    ${(Number(po.payment_made || po.paid_amount || 0) > 0) ? `
                        <div class="text-[10.5px] font-bold text-emerald-700 flex items-center gap-1 mt-0.5">
                            <span>Paid:</span> <span>${NKB.formatCurrency(po.payment_made || po.paid_amount || 0)}</span>
                        </div>
                        <div class="text-[10px] font-extrabold text-indigo-700 mt-0.5">
                            <span>Bal:</span> <span>${NKB.formatCurrency(Math.max(0, (po.grand_total || 0) - (po.payment_made || po.paid_amount || 0)))}</span>
                        </div>
                    ` : ''}
                </td>
                <td class="py-3.5 px-4 whitespace-nowrap border-y border-slate-200/90">${NKB.renderStatusBadge(po.status)}</td>
                <td class="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap rounded-r-2xl border-y border-r border-slate-200/90">
                    <button onclick="openViewPOModal('${po.id}')" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-flex items-center gap-1" title="View Full Order Info">
                        <span>👁️ View</span>
                    </button>
                    <a href="/print-po.html?id=${po.id}" class="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1" title="Print Purchase Order">
                        <span>🖨️ Print</span>
                    </a>
                    ${(po.jo_count === 0 && (po.status === 'PENDING_APPROVAL' || po.status === 'DRAFT')) ? `
                        <button onclick="openEditPOModal('${po.id}')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1" title="Edit Purchase Order (before JO)">
                            <span>✏️ Edit</span>
                        </button>
                    ` : ''}
                </td>
            </tr>
            `;
        }).join('');
    } else {
        tbody.innerHTML = `<tr><td colspan="4" class="py-6 text-center text-slate-400 bg-white rounded-2xl border border-slate-200 shadow-xs">No purchase orders placed yet.</td></tr>`;
    }
}

// -------------------------------------------------------------
// -------------------------------------------------------------
// 2. PLACE MULTI-ITEM PURCHASE ORDER
// -------------------------------------------------------------
let clientCartItems = [];

async function loadClientProducts() {
    const res = await NKB.api('/api/products?activeOnly=true');
    if (res.success && res.data) {
        clientProducts = res.data;
    }
}

function renderProductCards() {
    const container = document.getElementById('client-product-cards-grid');
    if (!container) return;

    if (clientProducts.length === 0) {
        container.innerHTML = '<div class="p-6 text-center text-slate-400">No products available in your catalog.</div>';
        return;
    }

    const isStandardCatalog = clientProducts.every(p => !p.has_custom_price);

    container.innerHTML = (isStandardCatalog ? `
        <div class="col-span-full p-3.5 bg-indigo-50/80 border border-indigo-200 rounded-2xl text-xs text-indigo-950 flex items-center gap-2 mb-1 font-medium">
            <span class="text-base">🏢</span>
            <div><strong>NKB Manufacturing Catalog:</strong> Showing all available cosmetic products. Select items and quantities below to place your Purchase Order.</div>
        </div>
    ` : '') + clientProducts.map(p => `
        <div class="p-4 rounded-2xl border border-slate-200 hover:border-indigo-200 bg-white hover:bg-slate-50/50 shadow-sm transition flex flex-col justify-between space-y-3">
            <div>
                <div class="flex justify-between items-start">
                    <span class="font-mono text-xs text-indigo-900 font-bold bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">${p.effective_sku || p.sku}</span>
                    <div class="flex items-center gap-1.5">
                        ${p.has_custom_price ? '<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">Contract Rate</span>' : ''}
                        <span class="badge bg-slate-100 text-slate-700 text-[10px]">${p.category}</span>
                    </div>
                </div>
                <h4 class="font-black text-slate-950 text-sm mt-1">${p.name}</h4>
                <p class="text-[11px] text-slate-700 font-medium line-clamp-2 mt-0.5">${p.description || ''}</p>
            </div>
            <div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-3">
                <div>
                    <span class="text-[10px] text-slate-600 uppercase font-bold">Your Price</span>
                    <div class="text-base font-black text-indigo-950">₱${Number(p.default_price || 0).toFixed(2)}<span class="text-xs text-slate-500 font-normal"> / ${p.unit || 'pc'}</span></div>
                </div>
                <div class="flex items-center gap-2">
                    <input type="number" min="50" step="50" value="500" id="catalog-qty-${p.id}" class="w-20 px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 text-center focus:ring-2 focus:ring-indigo-500">
                    <button type="button" onclick="addToClientCart('${p.id}')" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-bold shadow-sm shadow-indigo-600/30 transition flex items-center gap-1">
                        <span>➕</span><span>Add to PO</span>
                    </button>
                </div>
            </div>
        </div>
    `).join('');

    renderClientCart();
}

function addToClientCart(productId) {
    const prod = clientProducts.find(p => p.id === productId);
    if (!prod) return;

    const qtyInput = document.getElementById(`catalog-qty-${productId}`);
    const qty = qtyInput ? (parseInt(qtyInput.value) || 500) : 500;

    const defaultDeliveryDate = document.getElementById('client-delivery-date')?.value || null;
    clientCartItems.push({
        product_id: prod.id,
        name: prod.name,
        sku: prod.effective_sku || prod.sku,
        size: prod.size || '',
        unit_price: Number(prod.default_price || 0),
        target_quantity: qty,
        delivery_date: defaultDeliveryDate
    });

    NKB.showToast(`Added ${NKB.formatNumber(qty)} pcs of ${prod.name} to order!`, 'success');
    renderClientCart();
}

function removeFromClientCart(index) {
    clientCartItems.splice(index, 1);
    renderClientCart();
}

function updateClientCartQty(index, newQty) {
    const qty = parseInt(newQty) || 0;
    if (qty <= 0) {
        removeFromClientCart(index);
    } else {
        clientCartItems[index].target_quantity = qty;
        renderClientCart();
    }
}

function updateClientCartSize(index, value) {
    if (clientCartItems[index]) {
        clientCartItems[index].size = value ? value.trim() : '';
    }
}
window.updateClientCartSize = updateClientCartSize;

function updateClientCartDeliveryDate(index, value) {
    if (clientCartItems[index]) {
        clientCartItems[index].delivery_date = value ? value.trim() : null;
    }
}
window.updateClientCartDeliveryDate = updateClientCartDeliveryDate;

function renderClientCart() {
    const tbody = document.getElementById('client-po-items-table-body');
    const countEl = document.getElementById('cart-item-count');
    const totalQtyEl = document.getElementById('client-summary-total-qty');
    const subtotalEl = document.getElementById('client-summary-subtotal');
    const grandTotalEl = document.getElementById('client-summary-grand-total');

    if (countEl) countEl.textContent = clientCartItems.length;

    let totalQty = 0;
    let grandTotal = 0;

    if (!tbody) return;

    if (clientCartItems.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-400 font-medium">No products added yet. Click "+ Add to PO" on any product to the left.</td></tr>`;
    } else {
        tbody.innerHTML = clientCartItems.map((item, idx) => {
            const lineSubtotal = (item.target_quantity || 0) * (item.unit_price || 0);
            totalQty += item.target_quantity || 0;
            grandTotal += lineSubtotal;

            return `
                <tr class="hover:bg-slate-50 transition">
                    <td class="py-2.5 px-3">
                        <div class="font-black text-slate-950 text-xs">${item.name}</div>
                        <div class="text-[10px] text-indigo-900 font-bold font-mono bg-indigo-50 border border-indigo-200 px-1 rounded inline-block mt-0.5">${item.sku}</div>
                    </td>
                    <td class="py-2.5 px-2 text-center">
                        <input type="text" 
                               value="${item.size ? item.size.replace(/"/g, '&quot;') : ''}" 
                               oninput="updateClientCartSize(${idx}, this.value)" 
                               placeholder="e.g. 50ml"
                               class="w-24 px-2 py-1 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 text-center focus:ring-2 focus:ring-indigo-500"
                               title="Net Content / Size">
                    </td>
                    <td class="py-2.5 px-2">
                        <input type="number" min="1" step="1" 
                               value="${item.target_quantity}" 
                               onchange="updateClientCartQty(${idx}, this.value)" 
                               class="w-20 px-2 py-1 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 text-center focus:ring-2 focus:ring-indigo-500">
                    </td>
                    <td class="py-2.5 px-2 whitespace-nowrap font-mono">
                        <span class="font-bold text-indigo-950">₱${Number(item.unit_price || 0).toFixed(2)}</span>
                        <span class="text-[9px] uppercase px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold ml-1">Fixed</span>
                    </td>
                    <td class="py-2.5 px-2">
                        <input type="date" 
                               value="${item.delivery_date || ''}" 
                               onchange="updateClientCartDeliveryDate(${idx}, this.value)" 
                               class="w-32 px-1.5 py-1 border border-slate-300 rounded-lg text-xs font-medium text-slate-900 focus:ring-2 focus:ring-indigo-500"
                               title="Optional delivery date for this product">
                    </td>
                    <td class="py-2.5 px-2 font-extrabold text-indigo-900 font-mono">
                        ${NKB.formatCurrency(lineSubtotal)}
                    </td>
                    <td class="py-2.5 px-2 text-center whitespace-nowrap">
                        <button type="button" onclick="duplicateClientCartItem(${idx})" class="p-1 hover:bg-indigo-50 text-indigo-600 hover:text-indigo-800 rounded transition font-bold mr-1" title="Add another line for this product">
                            ➕
                        </button>
                        <button type="button" onclick="removeFromClientCart(${idx})" class="p-1 hover:bg-rose-50 text-rose-500 hover:text-rose-700 rounded transition font-bold" title="Remove item">
                            ✖
                        </button>
                    </td>
                </tr>
            `;
        }).join('');
    }

    if (totalQtyEl) totalQtyEl.textContent = `${NKB.formatNumber(totalQty)} pcs`;
    if (subtotalEl) subtotalEl.textContent = NKB.formatCurrency(grandTotal);
    if (grandTotalEl) grandTotalEl.textContent = NKB.formatCurrency(grandTotal);
}

function duplicateClientCartItem(index) {
    if (!clientCartItems[index]) return;
    const item = clientCartItems[index];
    clientCartItems.push({
        product_id: item.product_id,
        name: item.name,
        sku: item.sku,
        size: item.size || '',
        unit_price: item.unit_price,
        target_quantity: item.target_quantity,
        delivery_date: item.delivery_date || null
    });
    renderClientCart();
    NKB.showToast(`Added another line item for ${item.name}!`, 'success');
}
window.duplicateClientCartItem = duplicateClientCartItem;

async function submitClientPO(e) {
    e.preventDefault();
    if (clientCartItems.length === 0) {
        NKB.showToast('Please add at least one product to your order before submitting.', 'error');
        return;
    }

    const policy = document.querySelector('input[name="client_billing_policy"]:checked')?.value || 'ACTUAL_DELIVERY';
    const notes = document.getElementById('client-order-notes')?.value || '';
    const customerPoNumber = document.getElementById('client-customer-po-number')?.value?.trim() || undefined;
    const deliveryDate = document.getElementById('client-delivery-date')?.value?.trim() || undefined;

    const orderPayload = {
        billing_policy: policy,
        customer_po_number: customerPoNumber,
        expected_delivery_date: deliveryDate,
        notes,
        items: clientCartItems.map(item => ({
            product_id: item.product_id,
            size: item.size || undefined,
            target_quantity: item.target_quantity,
            unit_price: Math.round(Number(item.unit_price || 0) * 100) / 100,
            delivery_date: item.delivery_date ? item.delivery_date.trim() : undefined
        }))
    };

    // If user is not signed in (Guest Mode), save order and prompt Google verification!
    if (!NKB.user) {
        pendingGuestOrder = orderPayload;
        openGoogleVerifyModal();
        return;
    }

    await executeSubmitPO(orderPayload, e.target);
}

async function executeSubmitPO(orderPayload, formEl) {
    const submitBtn = (formEl && formEl.querySelector) ? formEl.querySelector('button[type="submit"]') : document.querySelector('#form-client-po button[type="submit"]');
    if (submitBtn) {
        if (submitBtn.disabled) return;
        submitBtn.disabled = true;
        submitBtn.dataset.origHtml = submitBtn.innerHTML;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i> Submitting Order...';
    }

    try {
        const res = await NKB.api('/api/orders', {
            method: 'POST',
            body: JSON.stringify(orderPayload)
        });

        if (res.success) {
            NKB.showToast(`🎉 Purchase Order ${res.data.po_number} submitted successfully!`, 'success');
            clientCartItems = [];
            renderClientCart();
            switchClientTab('my-orders');
            if (res.data && res.data.id) {
                await openViewPOModal(res.data.id);
            }
        } else {
            NKB.showToast(res.error || 'Failed to submit order.', 'error');
        }
    } catch (err) {
        NKB.showToast(err.message || 'Error submitting order.', 'error');
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            if (submitBtn.dataset.origHtml) submitBtn.innerHTML = submitBtn.dataset.origHtml;
        }
    }
}
window.submitClientPO = submitClientPO;

// -------------------------------------------------------------
// GOOGLE VERIFICATION & COMPANY LOGIN MODALS
// -------------------------------------------------------------
function openGoogleVerifyModal() {
    const modal = document.getElementById('modal-google-verify');
    if (modal) {
        modal.classList.remove('hidden');
        const errEl = document.getElementById('google-verify-error');
        if (errEl) errEl.classList.add('hidden');
        const emailInput = document.getElementById('gverify-email');
        if (emailInput) emailInput.focus();
    }
}
window.openGoogleVerifyModal = openGoogleVerifyModal;

function closeGoogleVerifyModal() {
    const modal = document.getElementById('modal-google-verify');
    if (modal) modal.classList.add('hidden');
}
window.closeGoogleVerifyModal = closeGoogleVerifyModal;

function quickFillGoogle(name, email, company, phone) {
    const nEl = document.getElementById('gverify-name');
    const eEl = document.getElementById('gverify-email');
    const cEl = document.getElementById('gverify-company');
    const pEl = document.getElementById('gverify-phone');
    if (nEl) nEl.value = name;
    if (eEl) eEl.value = email;
    if (cEl) cEl.value = company;
    if (pEl) pEl.value = phone;
}
window.quickFillGoogle = quickFillGoogle;

async function submitGoogleVerification(e) {
    e.preventDefault();
    const email = document.getElementById('gverify-email')?.value.trim();
    const name = document.getElementById('gverify-name')?.value.trim();
    const company_name = document.getElementById('gverify-company')?.value.trim();
    const phone = document.getElementById('gverify-phone')?.value.trim();
    const errEl = document.getElementById('google-verify-error');
    const submitBtn = document.getElementById('btn-submit-google-verify');

    if (!email || !name) {
        if (errEl) {
            errEl.textContent = 'Please enter both your Google email and full name.';
            errEl.classList.remove('hidden');
        }
        return;
    }

    if (errEl) errEl.classList.add('hidden');
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.origHtml = submitBtn.innerHTML;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i> Verifying...';
    }

    try {
        const res = await NKB.api('/api/auth/google-verify', {
            method: 'POST',
            body: JSON.stringify({
                email,
                name,
                company_name: company_name || `${name}'s Brand`,
                phone: phone || '',
                google_id: `g_${Date.now()}`
            })
        });

        if (res.success && res.token) {
            localStorage.setItem('nkb_token', res.token);
            await NKB.init();
            setupGuestModeUI(false);
            closeGoogleVerifyModal();
            NKB.showToast(`Google Account verified! Welcome, ${res.user.name}.`, 'success');

            // If there's a pending order, dispatch it immediately!
            if (pendingGuestOrder) {
                const orderToSubmit = pendingGuestOrder;
                pendingGuestOrder = null;
                await executeSubmitPO(orderToSubmit);
            }
        } else {
            if (errEl) {
                errEl.textContent = res.error || 'Google verification failed.';
                errEl.classList.remove('hidden');
            }
        }
    } catch (err) {
        if (errEl) {
            errEl.textContent = err.message || 'Network error during Google verification.';
            errEl.classList.remove('hidden');
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            if (submitBtn.dataset.origHtml) submitBtn.innerHTML = submitBtn.dataset.origHtml;
        }
    }
}
window.submitGoogleVerification = submitGoogleVerification;

function openCompanyLoginModal() {
    const modal = document.getElementById('modal-company-login');
    if (modal) {
        modal.classList.remove('hidden');
        const errEl = document.getElementById('company-login-error');
        if (errEl) errEl.classList.add('hidden');
        const emailInput = document.getElementById('company-email');
        if (emailInput) emailInput.focus();
    }
}
window.openCompanyLoginModal = openCompanyLoginModal;

function closeCompanyLoginModal() {
    const modal = document.getElementById('modal-company-login');
    if (modal) modal.classList.add('hidden');
}
window.closeCompanyLoginModal = closeCompanyLoginModal;

function quickFillCompany(email, password) {
    const eEl = document.getElementById('company-email');
    const pEl = document.getElementById('company-password');
    if (eEl) eEl.value = email;
    if (pEl) pEl.value = password;
}
window.quickFillCompany = quickFillCompany;

async function submitCompanyLogin(e) {
    e.preventDefault();
    const email = document.getElementById('company-email')?.value.trim();
    const password = document.getElementById('company-password')?.value;
    const errEl = document.getElementById('company-login-error');
    const submitBtn = document.getElementById('btn-submit-company-login');

    if (!email || !password) {
        if (errEl) {
            errEl.textContent = 'Please enter both email and password.';
            errEl.classList.remove('hidden');
        }
        return;
    }

    if (errEl) errEl.classList.add('hidden');
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.origHtml = submitBtn.innerHTML;
        submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i> Signing in...';
    }

    try {
        const res = await NKB.api('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password })
        });

        if (res.success && res.token) {
            localStorage.setItem('nkb_token', res.token);
            await NKB.init();
            setupGuestModeUI(false);
            closeCompanyLoginModal();
            NKB.showToast(`Welcome back, ${res.user.name}!`, 'success');
            await loadClientProducts();
            switchClientTab('dashboard');
        } else {
            if (errEl) {
                errEl.textContent = res.error || 'Invalid corporate credentials.';
                errEl.classList.remove('hidden');
            }
        }
    } catch (err) {
        if (errEl) {
            errEl.textContent = err.message || 'Network error.';
            errEl.classList.remove('hidden');
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            if (submitBtn.dataset.origHtml) submitBtn.innerHTML = submitBtn.dataset.origHtml;
        }
    }
}
window.submitCompanyLogin = submitCompanyLogin;

function closeClientModal() {
    const gModal = document.getElementById('modal-google-verify');
    if (gModal && !gModal.classList.contains('hidden')) {
        closeGoogleVerifyModal();
        return;
    }
    const cModal = document.getElementById('modal-company-login');
    if (cModal && !cModal.classList.contains('hidden')) {
        closeCompanyLoginModal();
        return;
    }
    const sModal = document.getElementById('modal-contact-support');
    if (sModal && !sModal.classList.contains('hidden')) {
        closeContactSupportModal();
        return;
    }
    const drModal = document.getElementById('modal-dr-accept');
    if (drModal) {
        drModal.remove();
        return;
    }
    const dynamicModals = document.querySelectorAll('#client-modals-root > div:not(#modal-google-verify):not(#modal-company-login):not(#modal-contact-support)');
    if (dynamicModals.length > 0) {
        dynamicModals.forEach(m => m.remove());
    }
}
window.closeClientModal = closeClientModal;

// Contact Support & Online Inquiries Handlers
function openContactSupportModal() {
    const modal = document.getElementById('modal-contact-support');
    if (modal) {
        modal.classList.remove('hidden');
        const alertEl = document.getElementById('contact-support-alert');
        if (alertEl) alertEl.classList.add('hidden');

        // Prepopulate if logged in
        if (NKB.user) {
            const nameEl = document.getElementById('support-name');
            const emailEl = document.getElementById('support-email');
            const compEl = document.getElementById('support-company');
            const phoneEl = document.getElementById('support-phone');
            if (nameEl && !nameEl.value) nameEl.value = NKB.user.name || '';
            if (emailEl && !emailEl.value) emailEl.value = NKB.user.email || '';
            if (compEl && !compEl.value) compEl.value = NKB.user.companyName || '';
            if (phoneEl && !phoneEl.value) phoneEl.value = NKB.user.phone || '';
        }

        const msgInput = document.getElementById('support-message');
        if (msgInput) msgInput.focus();
    }
}
window.openContactSupportModal = openContactSupportModal;

function closeContactSupportModal() {
    const modal = document.getElementById('modal-contact-support');
    if (modal) modal.classList.add('hidden');
}
window.closeContactSupportModal = closeContactSupportModal;

async function submitContactSupportInquiry(e) {
    e.preventDefault();
    const name = document.getElementById('support-name')?.value.trim();
    const email = document.getElementById('support-email')?.value.trim();
    const company_name = document.getElementById('support-company')?.value.trim();
    const phone = document.getElementById('support-phone')?.value.trim();
    const subject = document.getElementById('support-subject')?.value.trim();
    const message = document.getElementById('support-message')?.value.trim();

    const alertEl = document.getElementById('contact-support-alert');
    const submitBtn = document.getElementById('btn-submit-support');

    if (!email || !message) {
        if (alertEl) {
            alertEl.className = 'p-3 rounded-xl text-xs font-bold bg-rose-50 border border-rose-200 text-rose-700';
            alertEl.textContent = 'Please provide both your email address and message.';
            alertEl.classList.remove('hidden');
        }
        return;
    }

    if (alertEl) alertEl.classList.add('hidden');
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.dataset.origHtml = submitBtn.innerHTML;
        submitBtn.innerHTML = '<span class="inline-block animate-pulse">⏳ Sending to IT Admin...</span>';
    }

    try {
        const res = await NKB.api('/api/chat/inquiry', {
            method: 'POST',
            body: JSON.stringify({ name, email, phone, company_name, subject, message })
        });

        if (res.success) {
            if (alertEl) {
                alertEl.className = 'p-3 rounded-xl text-xs font-bold bg-emerald-50 border border-emerald-200 text-emerald-800';
                alertEl.textContent = res.message || 'Your inquiry has been sent to IT Support! We will contact you shortly.';
                alertEl.classList.remove('hidden');
            }
            NKB.showToast('Inquiry sent successfully to IT Support!', 'success');
            const msgInput = document.getElementById('support-message');
            if (msgInput) msgInput.value = '';

            setTimeout(() => {
                closeContactSupportModal();
                if (alertEl) alertEl.classList.add('hidden');
            }, 2500);
        } else {
            if (alertEl) {
                alertEl.className = 'p-3 rounded-xl text-xs font-bold bg-rose-50 border border-rose-200 text-rose-700';
                alertEl.textContent = res.error || res.message || 'Failed to submit inquiry.';
                alertEl.classList.remove('hidden');
            }
        }
    } catch (err) {
        if (alertEl) {
            alertEl.className = 'p-3 rounded-xl text-xs font-bold bg-rose-50 border border-rose-200 text-rose-700';
            alertEl.textContent = err.message || 'Failed to submit inquiry.';
            alertEl.classList.remove('hidden');
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            if (submitBtn.dataset.origHtml) submitBtn.innerHTML = submitBtn.dataset.origHtml;
        }
    }
}
window.submitContactSupportInquiry = submitContactSupportInquiry;

// -------------------------------------------------------------
// 3. MY PURCHASE ORDERS
// -------------------------------------------------------------
async function loadClientOrders() {
    const res = await NKB.api('/api/orders');
    const tbody = document.getElementById('client-table-all-orders');

    if (res.success && res.data && res.data.length > 0) {
        tbody.innerHTML = res.data.map(po => {
            const itemsList = (po.items && po.items.length > 0)
                ? po.items.map(it => {
                    const target = Number(it.target_quantity) || 0;
                    const del = Number(it.delivered_quantity != null ? it.delivered_quantity : (it.total_delivered || 0));
                    const pct = target > 0 ? Math.min(100, Math.round((del / target) * 100)) : (del > 0 ? 100 : 0);
                    const barColor = (po.status === 'COMPLETED' || (del >= target && target > 0)) ? 'bg-emerald-500' : (del > 0 ? 'bg-amber-500' : 'bg-slate-300');
                    return `
                    <div class="bg-slate-50 hover:bg-indigo-50/50 p-2 rounded-xl border border-slate-200 transition mb-1 last:mb-0">
                        <div class="flex items-center justify-between text-[11px]">
                            <div class="truncate max-w-[150px]">
                                <span class="font-black text-slate-950 text-xs block truncate" title="${it.product_name}">${it.product_name}</span>
                                <span class="text-[10px] text-indigo-900 font-mono font-bold bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200 inline-block mt-0.5">${it.sku}</span>
                            </div>
                            <div class="text-right font-mono ml-2 flex-shrink-0">
                                <span class="font-black text-slate-950 text-xs block">${NKB.formatNumber(it.target_quantity)} ${it.unit || 'pcs'}</span>
                                <span class="text-[10px] text-emerald-900 font-bold font-mono">@ ₱${Number(it.unit_price).toFixed(2)}</span>
                            </div>
                        </div>
                        <div class="mt-1.5 pt-1 border-t border-slate-200/70">
                            <div class="flex items-center justify-between text-[10px] font-mono mb-0.5">
                                <span class="font-bold text-slate-600">Delivered: ${NKB.formatNumber(del)} / ${NKB.formatNumber(target)}</span>
                                <span class="font-black ${pct >= 100 ? 'text-emerald-700' : (del > 0 ? 'text-amber-700' : 'text-slate-500')}">${pct}%</span>
                            </div>
                            <div class="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                                <div class="${barColor} h-full rounded-full transition-all duration-300" style="width: ${pct}%"></div>
                            </div>
                        </div>
                    </div>
                `;
                }).join('')
                : '<span class="text-slate-400 italic text-[11px]">No items</span>';

            const isVoided = po.status === 'VOIDED';
            const statusBorderColor = isVoided ? 'border-l-rose-500' :
                po.status === 'COMPLETED' ? 'border-l-emerald-600' :
                po.status === 'APPROVED' ? 'border-l-indigo-600' :
                po.status === 'IN_PRODUCTION' ? 'border-l-blue-600' :
                po.status === 'PARTIALLY_DELIVERED' ? 'border-l-purple-600' :
                (po.status === 'PENDING_APPROVAL' || po.status === 'DRAFT') ? 'border-l-amber-500' :
                'border-l-slate-400';

            return `
            <tr class="bg-white hover:bg-slate-50/90 transition shadow-xs rounded-2xl group ${isVoided ? 'opacity-60 bg-rose-50/20' : ''}">
                <td class="py-3.5 px-4 whitespace-nowrap rounded-l-2xl border-y border-l border-slate-200/90 border-l-4 ${statusBorderColor}">
                    <div class="text-[11px] text-slate-500 font-semibold leading-none mb-1">
                        <span>${NKB.formatDate(po.po_date)}</span>
                        ${po.expected_delivery_date ? `<span class="text-[10px] text-emerald-700 font-bold ml-1.5" title="Delivery Date">· 🚚 Due: ${NKB.formatDate(po.expected_delivery_date)}</span>` : ''}
                    </div>
                    <button type="button" onclick="openViewPOModal('${po.id}')" class="font-mono font-black text-indigo-600 hover:text-indigo-800 hover:underline text-left block text-sm tracking-tight" title="Click to view full PO details">
                        ${po.po_number}
                    </button>
                    ${po.is_revisioned === 1 ? `
                        <span class="px-1.5 py-0.2 rounded text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-300 inline-flex items-center gap-0.5 shadow-2xs" title="${po.revision_notes ? NKB.escapeHtml(po.revision_notes) : 'Revised Order'}">
                            <span>🔄</span> REV ${po.revision_count || 1}
                        </span>
                    ` : ''}
                    ${po.customer_po_number ? `
                        <div class="mt-0.5">
                            <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 inline-flex items-center gap-1" title="Your PO Reference: ${po.customer_po_number}">
                                🏷️ ${po.customer_po_number}
                            </span>
                        </div>
                    ` : ''}
                    ${po.form_of_payment ? `
                        <div class="mt-1">
                            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-700 border border-blue-200 inline-flex items-center gap-1" title="Term of Payment: ${po.form_of_payment}">
                                💳 ${po.form_of_payment}
                            </span>
                        </div>
                    ` : ''}
                </td>
                <td class="py-3.5 px-4 border-y border-slate-200/90">
                    <div class="space-y-1 w-60">
                        ${itemsList}
                    </div>
                </td>
                <td class="py-3.5 px-4 font-bold text-slate-800 whitespace-nowrap font-mono border-y border-slate-200/90">${NKB.formatNumber(po.total_target_quantity)} pcs</td>
                <td class="py-3.5 px-4 font-extrabold text-slate-900 whitespace-nowrap font-mono border-y border-slate-200/90">${NKB.formatCurrency(po.grand_total)}</td>
                <td class="py-3.5 px-4 whitespace-nowrap border-y border-slate-200/90">${NKB.renderStatusBadge(po.status)}</td>
                <td class="py-3.5 px-4 text-right space-x-1.5 whitespace-nowrap rounded-r-2xl border-y border-r border-slate-200/90">
                    <button onclick="openViewPOModal('${po.id}')" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-flex items-center gap-1" title="View Full Order Info">
                        <span>👁️ View</span>
                    </button>
                    <a href="/print-po.html?id=${po.id}" class="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1" title="Print Purchase Order">
                        <span>🖨️ Print</span>
                    </a>
                    ${(po.jo_count === 0 && (po.status === 'PENDING_APPROVAL' || po.status === 'DRAFT')) ? `
                        <button onclick="openEditPOModal('${po.id}')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 rounded-lg text-xs font-bold transition inline-flex items-center gap-1" title="Edit Purchase Order (before JO)">
                            <span>✏️ Edit</span>
                        </button>
                    ` : ''}
                </td>
            </tr>
            `;
        }).join('');
    } else {
        tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-slate-400 bg-white rounded-2xl border border-slate-200 shadow-xs">No orders found.</td></tr>`;
    }
}

// -------------------------------------------------------------
// 4. PRODUCTION TRACKING TIMELINE
// -------------------------------------------------------------
async function loadClientTracking() {
    const [batchesRes, ordersRes] = await Promise.all([
        NKB.api('/api/production/batches'),
        NKB.api('/api/orders')
    ]);

    const container = document.getElementById('client-production-timeline-container');
    if (!container) return;

    if (batchesRes.success && batchesRes.data && batchesRes.data.length > 0) {
        container.innerHTML = batchesRes.data.map(b => {
            // Determine active step (0-5)
            let step = 1;
            if (b.status === 'MIXING') step = 2;
            else if (b.status === 'BOTTLING') step = 3;
            else if (b.status === 'QC_PASSED' || b.status === 'EXCEPTION_REQUIRES_APPROVAL') step = 4;
            else if (b.status === 'APPROVED_FOR_DISPATCH' || b.status === 'COMPLETED') step = 5;

            return `
                <div class="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-sm space-y-6">
                    <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-100 pb-4">
                        <div>
                            <span class="text-xs font-mono text-indigo-600 font-bold">BATCH: ${b.batch_number}</span>
                            <h3 class="text-lg font-black text-slate-900">${b.product_name} <span class="text-xs font-normal text-slate-400">(${b.sku})</span></h3>
                            <div class="text-xs text-slate-500 flex flex-wrap items-center gap-2 mt-1">
                                <span>PO Ref:</span>
                                <button onclick="openViewPOModal('${b.po_id}')" class="font-bold text-indigo-600 hover:text-indigo-800 hover:underline inline-flex items-center gap-1" title="View Purchase Order Details">
                                    ${b.po_number}
                                </button>
                                <span class="text-slate-300">|</span>
                                <span>JO Ref: <strong class="text-slate-700">${b.jo_number}</strong></span>
                                <button onclick="openViewPOModal('${b.po_id}')" class="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-[11px] font-bold transition inline-flex items-center gap-1" title="View Purchase Order Details">
                                    👁️ View PO
                                </button>
                            </div>
                        </div>
                        <div class="text-right">
                            ${NKB.renderStatusBadge(b.status)}
                            <div class="text-xs text-slate-400 mt-1">Target: ${NKB.formatNumber(b.target_quantity)} pcs</div>
                        </div>
                    </div>

                    <!-- Progress Stepper -->
                    <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
                        <div class="p-3 rounded-xl ${step >= 1 ? 'bg-indigo-50 border-2 border-indigo-500' : 'bg-slate-50 border border-slate-200'}">
                            <div class="text-xs font-bold ${step >= 1 ? 'text-indigo-900' : 'text-slate-400'}">1. Order Approved</div>
                            <div class="text-[10px] text-slate-500 mt-0.5">Formulation Assigned</div>
                        </div>
                        <div class="p-3 rounded-xl ${step >= 2 ? 'bg-indigo-50 border-2 border-indigo-500' : 'bg-slate-50 border border-slate-200'}">
                            <div class="text-xs font-bold ${step >= 2 ? 'text-indigo-900' : 'text-slate-400'}">2. Batch Mixing</div>
                            <div class="text-[10px] text-slate-500 mt-0.5">Bulk tank compounding</div>
                        </div>
                        <div class="p-3 rounded-xl ${step >= 3 ? 'bg-indigo-50 border-2 border-indigo-500' : 'bg-slate-50 border border-slate-200'}">
                            <div class="text-xs font-bold ${step >= 3 ? 'text-indigo-900' : 'text-slate-400'}">3. Bottling & Filling</div>
                            <div class="text-[10px] text-slate-500 mt-0.5">Capping & labeling</div>
                        </div>
                        <div class="p-3 rounded-xl ${step >= 4 ? 'bg-indigo-50 border-2 border-indigo-500' : 'bg-slate-50 border border-slate-200'}">
                            <div class="text-xs font-bold ${step >= 4 ? 'text-indigo-900' : 'text-slate-400'}">4. QC Lab Testing</div>
                            <div class="text-[10px] text-slate-500 mt-0.5">Tolerance & release</div>
                        </div>
                        <div class="p-3 rounded-xl ${step >= 5 ? 'bg-emerald-50 border-2 border-emerald-500' : 'bg-slate-50 border border-slate-200'}">
                            <div class="text-xs font-bold ${step >= 5 ? 'text-emerald-900' : 'text-slate-400'}">5. Ready for Dispatch</div>
                            <div class="text-[10px] text-slate-500 mt-0.5">DR delivery pending</div>
                        </div>
                    </div>

                    ${b.actual_yield > 0 ? `
                        <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                            <div>
                                <span class="text-xs text-slate-500 font-semibold">Production Yield Result:</span>
                                <div class="text-base font-extrabold text-slate-900">${NKB.formatNumber(b.actual_yield)} pcs finished</div>
                            </div>
                            <div>
                                ${NKB.renderVarianceBadge(b.variance_quantity, b.variance_percent)}
                            </div>
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');
    } else {
        container.innerHTML = `
            <div class="bg-white rounded-3xl p-12 text-center border border-slate-200 text-slate-400">
                <div class="text-4xl mb-3">⚗️</div>
                <div class="font-bold text-slate-600">No active production runs right now.</div>
                <div class="text-xs text-slate-400 mt-1">Once your Purchase Order is approved, real-time batching will appear here.</div>
            </div>
        `;
    }
}

// -------------------------------------------------------------
// 5. MY DELIVERIES & DIGITAL ACCEPTANCE
// -------------------------------------------------------------
async function loadClientDeliveries() {
    const res = await NKB.api('/api/deliveries');
    const tbody = document.getElementById('client-table-drs');

    if (res.success && res.data && res.data.length > 0) {
        tbody.innerHTML = res.data.map(dr => {
            const hasItems = Array.isArray(dr.items) && dr.items.length > 0;
            const progressHtml = hasItems ? dr.items.map(it => {
                const itemDelivered = it.delivered_quantity || 0;
                const itemTarget = it.po_target_quantity || itemDelivered;
                const itemCumul = it.cumulative_delivered_quantity || itemDelivered;
                const isPartial = itemCumul < itemTarget;
                const label = isPartial ? `Initial: ${NKB.formatNumber(itemDelivered)} pcs` : 'Completed Delivery';
                return NKB.renderDeliveryProgressBar(itemCumul, itemTarget, {
                    itemName: it.product_name,
                    batchNumber: it.batch_number,
                    label
                });
            }).join('') : NKB.renderDeliveryProgressBar(dr.po_delivered_total || dr.total_delivered, dr.po_total_target || dr.total_delivered, {
                label: ((dr.po_delivered_total || dr.total_delivered) < (dr.po_total_target || dr.total_delivered) ? `Initial: ${NKB.formatNumber(dr.total_delivered)} pcs` : 'Completed Delivery')
            });

            return `
            <tr class="hover:bg-slate-50 transition">
                <td class="py-3 px-4 font-bold text-indigo-600">
                    <div class="font-mono text-sm">${dr.dr_number}</div>
                    ${dr.so_number ? `<div class="text-[10px] text-slate-500 font-mono font-bold mt-0.5">SO: ${dr.so_number}</div>` : ''}
                </td>
                <td class="py-3 px-4 text-slate-600 whitespace-nowrap">${NKB.formatDate(dr.delivery_date)}</td>
                <td class="py-3 px-4 whitespace-nowrap">
                    <button onclick="openViewPOModal('${dr.po_id}')" class="font-bold text-indigo-600 hover:text-indigo-800 hover:underline block" title="View Purchase Order Details">
                        ${dr.po_number}
                    </button>
                    ${dr.so_number ? `<span class="text-[10px] font-mono text-slate-500 font-semibold">SO: ${dr.so_number}</span>` : ''}
                </td>
                <td class="py-3 px-4 min-w-[220px]">
                    ${progressHtml}
                </td>
                <td class="py-3 px-4 font-extrabold text-emerald-700 whitespace-nowrap">${dr.total_accepted > 0 ? NKB.formatNumber(dr.total_accepted) + ' pcs' : '<span class="text-amber-600 italic">Pending sign-off</span>'}</td>
                <td class="py-3 px-4 whitespace-nowrap">${NKB.renderStatusBadge(dr.status)}</td>
                <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                    <button onclick="openViewPOModal('${dr.po_id}')" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-block" title="View Purchase Order Details">
                        👁️ View PO
                    </button>
                    <a href="/print-dr.html?id=${dr.id}" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-block">
                        🖨️ View DR
                    </a>
                    ${dr.status === 'PENDING_CLIENT_ACCEPTANCE' ? `
                        <button onclick="openClientDRAcceptModal('${dr.id}')" class="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-white rounded-lg text-xs font-extrabold shadow-sm transition animate-pulse">
                            ✍️ Inspect & Accept
                        </button>
                    ` : ''}
                </td>
            </tr>
            `;
        }).join('');
    } else {
        tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-slate-400">No deliveries found.</td></tr>`;
    }
}

// Digital Signature Canvas Controller & Modal
async function openClientDRAcceptModal(drId) {
    const res = await NKB.api(`/api/deliveries/${drId}`);
    if (!res.success || !res.data) {
        NKB.showToast('Delivery record not found.', 'error');
        return;
    }
    const dr = res.data;

    const existingModal = document.getElementById('modal-dr-accept');
    if (existingModal) existingModal.remove();

    const overlay = document.createElement('div');
    overlay.id = 'modal-dr-accept';
    overlay.className = 'fixed inset-0 modal-backdrop flex items-center justify-center p-4 z-50 overflow-y-auto';
    overlay.innerHTML = `
            <div class="bg-white rounded-3xl max-w-2xl w-full p-6 sm:p-8 shadow-2xl space-y-6 my-8">
                <div class="flex justify-between items-center border-b border-slate-100 pb-4">
                    <div>
                        <span class="text-xs font-bold text-amber-600 uppercase">Physical Goods Inspection</span>
                        <h3 class="text-xl font-black text-slate-900">Accept Delivery Receipt: ${dr.dr_number}</h3>
                        <div class="text-xs text-slate-500 mt-1 font-mono">PO: <strong class="text-slate-800">${dr.po_number || 'N/A'}</strong> • SO: <strong class="text-slate-800">${dr.so_number || (dr.po_number ? dr.po_number.replace('PO-', 'SO-') : '—')}</strong></div>
                    </div>
                    <button onclick="closeClientModal()" class="text-slate-400 hover:text-slate-600 font-bold text-lg">&times;</button>
                </div>

                <div class="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-1.5">
                    <div class="font-bold">📋 Instructions for Receiving Personnel:</div>
                    <div>Inspect master cartons and bottle seals. Verify count against actual delivered quantity. Any accepted units will be officially billed under your agreed purchase order rate.</div>
                </div>

                <!-- Items Breakdown Inspection Table -->
                <div class="border rounded-2xl overflow-hidden text-xs">
                    <table class="w-full text-left">
                        <thead class="bg-slate-50 border-b text-slate-600 font-bold uppercase">
                            <tr>
                                <th class="p-3">Product & Batch</th>
                                <th class="p-3 min-w-[150px]">Delivered & Progress</th>
                                <th class="p-3">Accepted Qty</th>
                                <th class="p-3">Rejected / Damaged</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-slate-100 font-medium">
                            ${dr.items.map(item => `
                                <tr>
                                    <td class="p-3">
                                        <div class="font-bold text-slate-900">${item.product_name}</div>
                                        <div class="text-[10px] text-slate-400 font-mono">Batch: ${item.batch_number} (Exp: ${NKB.formatDate(item.expiry_date)})</div>
                                    </td>
                                    <td class="p-3">
                                        <div class="font-extrabold text-slate-900 font-mono text-xs mb-1">${NKB.formatNumber(item.delivered_quantity)} pcs</div>
                                        ${NKB.renderDeliveryProgressBar(item.cumulative_delivered_quantity || item.delivered_quantity, item.po_target_quantity || item.delivered_quantity, { compact: true })}
                                    </td>
                                    <td class="p-3">
                                        <input type="number" id="accept-item-${item.id}" value="${item.delivered_quantity}" max="${item.delivered_quantity}" min="0" oninput="validateItemCounts('${item.id}', ${item.delivered_quantity})" class="w-24 px-2 py-1.5 border-2 border-emerald-300 rounded-lg font-bold text-emerald-900">
                                    </td>
                                    <td class="p-3">
                                        <input type="number" id="reject-item-${item.id}" value="0" max="${item.delivered_quantity}" min="0" oninput="validateRejectCounts('${item.id}', ${item.delivered_quantity})" class="w-20 px-2 py-1.5 border rounded-lg text-rose-700">
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>

                <!-- Digital Signature Block -->
                <form id="form-digital-sign" onsubmit="submitDigitalDRAcceptance(event, '${dr.id}')" class="space-y-4 text-xs font-semibold">
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                            <label class="block text-slate-600 mb-1">Authorized Receiver Full Name</label>
                            <input type="text" id="signer-name" value="${NKB.user ? NKB.user.name : ''}" required placeholder="e.g. Maria Santos" class="w-full px-3 py-2 border rounded-xl bg-slate-50">
                        </div>
                        <div>
                            <label class="block text-slate-600 mb-1">Title / Designation</label>
                            <input type="text" id="signer-title" value="Purchasing Manager" required placeholder="e.g. Warehouse Lead / Manager" class="w-full px-3 py-2 border rounded-xl bg-slate-50">
                        </div>
                    </div>

                    <!-- Signature Pad Canvas -->
                    <div>
                        <div class="flex justify-between items-center mb-1">
                            <label class="block text-slate-600">Digital Signature (Draw or Sign below)</label>
                            <button type="button" onclick="clearSignatureCanvas()" class="text-indigo-600 hover:underline text-[11px]">Clear Canvas</button>
                        </div>
                        <canvas id="dr-signature-canvas" width="560" height="130" class="signature-canvas w-full"></canvas>
                    </div>

                    <div>
                        <label class="block text-slate-600 mb-1">Receiving Remarks / Notes</label>
                        <textarea id="dr-acceptance-remarks" rows="2" placeholder="Received in good condition and count verified..." class="w-full px-3 py-2 border rounded-xl bg-slate-50">Received in full and verified.</textarea>
                    </div>

                    <div class="flex justify-end gap-3 pt-4 border-t border-slate-100">
                        <button type="button" onclick="closeClientModal()" class="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold">Cancel</button>
                        <button type="submit" class="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl shadow-lg shadow-emerald-600/30 transition">
                            ✅ Complete Digital Acceptance & Authorize Billing
                        </button>
                    </div>
                </form>
            </div>
    `;
    document.body.appendChild(overlay);

    setupSignatureCanvas();
}

function setupSignatureCanvas() {
    const canvas = document.getElementById('dr-signature-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let isDrawing = false;

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';

    function getPos(e) {
        const rect = canvas.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return {
            x: (clientX - rect.left) * (canvas.width / rect.width),
            y: (clientY - rect.top) * (canvas.height / rect.height)
        };
    }

    canvas.addEventListener('mousedown', (e) => {
        isDrawing = true;
        const pos = getPos(e);
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
    });

    canvas.addEventListener('mousemove', (e) => {
        if (!isDrawing) return;
        const pos = getPos(e);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
    });

    window.addEventListener('mouseup', () => { isDrawing = false; });

    // Touch events for mobile/tablet signature
    canvas.addEventListener('touchstart', (e) => {
        e.preventDefault();
        isDrawing = true;
        const pos = getPos(e);
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
    });

    canvas.addEventListener('touchmove', (e) => {
        e.preventDefault();
        if (!isDrawing) return;
        const pos = getPos(e);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
    });

    canvas.addEventListener('touchend', () => { isDrawing = false; });
}

function clearSignatureCanvas() {
    const canvas = document.getElementById('dr-signature-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function validateItemCounts(itemId, deliveredQty) {
    const acceptInput = document.getElementById(`accept-item-${itemId}`);
    const rejectInput = document.getElementById(`reject-item-${itemId}`);
    const acceptVal = parseInt(acceptInput.value) || 0;
    rejectInput.value = Math.max(0, deliveredQty - acceptVal);
}

function validateRejectCounts(itemId, deliveredQty) {
    const acceptInput = document.getElementById(`accept-item-${itemId}`);
    const rejectInput = document.getElementById(`reject-item-${itemId}`);
    const rejectVal = parseInt(rejectInput.value) || 0;
    acceptInput.value = Math.max(0, deliveredQty - rejectVal);
}

async function submitDigitalDRAcceptance(e, drId) {
    e.preventDefault();
    const signerName = document.getElementById('signer-name').value;
    const signerTitle = document.getElementById('signer-title').value;
    const remarks = document.getElementById('dr-acceptance-remarks').value;

    const canvas = document.getElementById('dr-signature-canvas');
    const signatureData = canvas ? canvas.toDataURL('image/png') : `Signed by ${signerName}`;

    // Collect item accept/reject quantities
    const acceptInputs = document.querySelectorAll('[id^="accept-item-"]');
    const items = [];

    acceptInputs.forEach(input => {
        const itemId = input.id.replace('accept-item-', '');
        const rejectInput = document.getElementById(`reject-item-${itemId}`);
        items.push({
            id: itemId,
            accepted_quantity: parseInt(input.value) || 0,
            rejected_quantity: parseInt(rejectInput.value) || 0,
            reason: 'Quality / seal check during client receiving'
        });
    });

    const res = await NKB.api(`/api/deliveries/${drId}/accept`, {
        method: 'POST',
        body: JSON.stringify({
            signer_name: signerName,
            signer_title: signerTitle,
            signature_data: signatureData,
            signature_type: 'DRAWN',
            items,
            acceptance_notes: remarks
        })
    });

    if (res.success) {
        NKB.showToast(res.message, 'success');
        closeClientModal();
        loadClientDeliveries();
        loadClientDashboard();
    } else {
        NKB.showToast(res.error || 'Failed to accept DR.', 'error');
    }
}

// -------------------------------------------------------------
// 6. INVOICES & SOA
// -------------------------------------------------------------
async function loadClientInvoices() {
    const res = await NKB.api('/api/invoices');
    const tbody = document.getElementById('client-table-invoices');

    if (res.success && res.data && res.data.length > 0) {
        tbody.innerHTML = res.data.map(si => `
            <tr class="hover:bg-slate-50 transition">
                <td class="py-3 px-4 font-bold text-indigo-600">${si.invoice_number}</td>
                <td class="py-3 px-4 text-slate-600">${NKB.formatDate(si.invoice_date)}</td>
                <td class="py-3 px-4 text-slate-600">${NKB.formatDate(si.due_date)}</td>
                <td class="py-3 px-4">
                    <div class="text-slate-700 font-medium">${si.dr_number}</div>
                    ${si.po_id ? `
                        <button onclick="openViewPOModal('${si.po_id}')" class="text-[11px] font-bold text-indigo-600 hover:underline block mt-0.5" title="View Purchase Order Details">
                            PO: ${si.po_number}
                        </button>
                    ` : ''}
                </td>
                <td class="py-3 px-4 font-extrabold text-slate-900">${NKB.formatCurrency(si.total_amount)}</td>
                <td class="py-3 px-4 font-bold text-emerald-700">${NKB.formatCurrency(si.paid_amount)}</td>
                <td class="py-3 px-4 font-extrabold text-rose-700">${NKB.formatCurrency(si.balance_due)}</td>
                <td class="py-3 px-4">${NKB.renderStatusBadge(si.status)}</td>
                <td class="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                    ${si.balance_due > 0.01 && si.status !== 'PAID' ? `
                        <button onclick="openClientPaymentModal('${si.id}', '${si.invoice_number}', ${si.balance_due})" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition inline-flex items-center gap-1 shadow-sm shadow-emerald-600/30 cursor-pointer" title="Submit Check Photo or Bank Deposit Slip">
                            <span>💳</span><span>Submit Proof</span>
                        </button>
                    ` : ''}
                    ${si.po_id ? `
                        <button onclick="openViewPOModal('${si.po_id}')" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-block" title="View Purchase Order Details">
                            👁️ View PO
                        </button>
                    ` : ''}
                    <a href="/print-invoice.html?id=${si.id}" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-block">
                        🖨️ View SI
                    </a>
                </td>
            </tr>
        `).join('');
    } else {
        tbody.innerHTML = `<tr><td colspan="9" class="py-6 text-center text-slate-400">No invoices issued yet.</td></tr>`;
    }

    loadClientSubmissions();
}

/**
 * Load Client Payment Submissions Table
 */
async function loadClientSubmissions() {
    const tbody = document.getElementById('client-table-submissions');
    if (!tbody) return;

    const res = await NKB.api('/api/payments/client-submissions/list');
    if (res.success && res.data && res.data.length > 0) {
        tbody.innerHTML = res.data.map(sub => {
            let statusBadge = '<span class="badge bg-amber-50 text-amber-700 border border-amber-200 font-bold">Pending Review</span>';
            if (sub.status === 'APPROVED') {
                statusBadge = '<span class="badge bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">Verified & Applied</span>';
            } else if (sub.status === 'REJECTED') {
                statusBadge = `<span class="badge bg-rose-50 text-rose-700 border border-rose-200 font-bold" title="${sub.rejection_reason || 'Rejected'}">Rejected</span>`;
            }

            return `
                <tr class="hover:bg-slate-50 transition">
                    <td class="py-3 px-4 font-mono font-bold text-slate-900">${sub.submission_number}</td>
                    <td class="py-3 px-4 font-bold text-indigo-600">${sub.invoice_number}</td>
                    <td class="py-3 px-4 text-slate-600">${NKB.formatDate(sub.created_at)}</td>
                    <td class="py-3 px-4 font-extrabold text-slate-900">${NKB.formatCurrency(sub.amount)}</td>
                    <td class="py-3 px-4">
                        <span class="font-bold text-slate-800">${(sub.payment_method || '').replace(/_/g, ' ')}</span>
                        ${sub.bank_name ? `<div class="text-[11px] text-slate-500">${sub.bank_name}</div>` : ''}
                    </td>
                    <td class="py-3 px-4 font-mono text-slate-700">${sub.check_number || sub.reference_number || '—'}</td>
                    <td class="py-3 px-4">
                        ${sub.attachment_url ? `
                            <a href="${sub.attachment_url}" target="_blank" class="px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[11px] inline-flex items-center gap-1 border border-indigo-200">
                                <span>🖼️</span><span>View</span>
                            </a>
                        ` : '<span class="text-slate-400">None</span>'}
                    </td>
                    <td class="py-3 px-4">${statusBadge}</td>
                </tr>
            `;
        }).join('');
    } else {
        tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-slate-400">No payment proofs submitted yet.</td></tr>`;
    }
}

/**
 * Open Client Payment Submission Modal
 */
let clientPaymentCompressedData = null;

function openClientPaymentModal(invoiceId, invoiceNumber, balanceDue) {
    clientPaymentCompressedData = null;
    const root = document.getElementById('client-modals-root');
    const modalId = 'modal-client-payment-upload';

    let existing = document.getElementById(modalId);
    if (existing) existing.remove();

    const wrapper = document.createElement('div');
    wrapper.id = modalId;
    wrapper.className = 'fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn';
    wrapper.innerHTML = `
        <div class="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden animate-scaleIn">
            <div class="p-6 bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 text-white flex items-center justify-between">
                <div>
                    <h3 class="text-base font-black flex items-center gap-2">
                        <span>💳</span><span>Submit Payment / Check Proof</span>
                    </h3>
                    <p class="text-xs text-emerald-200 mt-0.5">Upload bank transfer slip or photo of company check for invoice verification.</p>
                </div>
                <button type="button" onclick="closeClientPaymentModal()" class="text-slate-400 hover:text-white p-1 rounded-xl hover:bg-white/10 transition text-xl font-bold">&times;</button>
            </div>

            <form id="form-client-submit-payment" onsubmit="handleClientPaymentSubmit(event, '${invoiceId}')" class="p-6 space-y-4 text-xs">
                <!-- Invoice Info Banner -->
                <div class="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center justify-between">
                    <div>
                        <div class="text-[10px] text-emerald-800 font-bold uppercase tracking-wider">Invoice Reference</div>
                        <div class="text-sm font-black text-emerald-950 font-mono">${invoiceNumber}</div>
                    </div>
                    <div class="text-right">
                        <div class="text-[10px] text-emerald-800 font-bold uppercase tracking-wider">Balance Due</div>
                        <div class="text-base font-black text-rose-700">${NKB.formatCurrency(balanceDue)}</div>
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-slate-700 font-bold mb-1">Amount Paid (₱) *</label>
                        <input type="number" step="0.01" min="1" id="cps-amount" value="${balanceDue}" required class="w-full px-3 py-2 border border-slate-300 rounded-xl font-black text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                    </div>
                    <div>
                        <label class="block text-slate-700 font-bold mb-1">Payment Method *</label>
                        <select id="cps-method" required class="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                            <option value="CHECK" selected>Cheque / Check</option>
                            <option value="BANK_TRANSFER">Bank Deposit / Online Transfer</option>
                            <option value="GCASH">GCash / Maya / Digital</option>
                            <option value="CASH">Cash</option>
                        </select>
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-slate-700 font-bold mb-1">Drawee Bank Name *</label>
                        <input type="text" id="cps-bank" placeholder="e.g. BDO, BPI, Metrobank" required class="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                    </div>
                    <div>
                        <label class="block text-slate-700 font-bold mb-1">Check # or Txn Ref # *</label>
                        <input type="text" id="cps-ref" placeholder="e.g. 0048192 / FT2026-99" required class="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                    </div>
                </div>

                <div>
                    <label class="block text-slate-700 font-bold mb-1">Check Date / Transfer Date</label>
                    <input type="date" id="cps-check-date" value="${NKB.getManilaDate()}" class="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:outline-none">
                </div>

                <!-- Proof Image Upload with Client-Side Auto-Compression -->
                <div>
                    <label class="block text-slate-700 font-bold mb-1">Attach Check Photo / Bank Slip *</label>
                    <input type="file" id="cps-file" accept="image/*,.pdf" required onchange="handleClientProofFile(event)" class="w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-emerald-50 file:text-emerald-700 hover:file:bg-emerald-100 cursor-pointer">
                    <div id="cps-compression-status" class="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5">
                        <span>⚡ Smart Image Optimizer will automatically compress photo for instant upload.</span>
                    </div>
                    <div id="cps-preview-container" class="hidden mt-2 p-2 bg-slate-50 border border-slate-200 rounded-xl text-center">
                        <img id="cps-preview-img" src="" alt="Proof Preview" class="max-h-40 mx-auto rounded-lg object-contain border border-slate-200">
                    </div>
                </div>

                <div>
                    <label class="block text-slate-700 font-bold mb-1">Notes / Remarks (Optional)</label>
                    <textarea id="cps-notes" rows="2" placeholder="e.g. Deposited via BDO Online Banking, check cleared on..." class="w-full px-3 py-2 border border-slate-300 rounded-xl text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:outline-none"></textarea>
                </div>

                <div class="flex items-center gap-2 pt-2 border-t border-slate-200">
                    <button type="button" onclick="closeClientPaymentModal()" class="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold transition">
                        Cancel
                    </button>
                    <button type="submit" id="btn-submit-payment-proof" class="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-1.5 cursor-pointer">
                        <span>🚀</span><span>Submit Payment Proof</span>
                    </button>
                </div>
            </form>
        </div>
    `;

    root.appendChild(wrapper);
}

function closeClientPaymentModal() {
    const el = document.getElementById('modal-client-payment-upload');
    if (el) el.remove();
}

async function handleClientProofFile(e) {
    const file = e.target.files[0];
    if (!file) return;

    const statusEl = document.getElementById('cps-compression-status');
    const previewContainer = document.getElementById('cps-preview-container');
    const previewImg = document.getElementById('cps-preview-img');

    statusEl.innerHTML = '<span class="text-indigo-600 font-bold">⏳ Optimizing image on client-side...</span>';

    try {
        const origSizeKb = Math.round(file.size / 1024);
        const compressedBase64 = await NKB.compressImage(file, { maxWidth: 1600, maxHeight: 1600, quality: 0.82 });
        clientPaymentCompressedData = compressedBase64;

        // Calculate approximate compressed size from base64 length
        const compSizeKb = Math.round((compressedBase64.length * 3 / 4) / 1024);

        statusEl.innerHTML = `
            <span class="text-emerald-600 font-bold">✅ Optimized:</span>
            <span>${origSizeKb} KB → <strong>${compSizeKb} KB</strong> (Ready for high-speed upload)</span>
        `;

        if (previewImg && previewContainer) {
            previewImg.src = compressedBase64;
            previewContainer.classList.remove('hidden');
        }
    } catch (err) {
        console.error('Compression error:', err);
        statusEl.innerHTML = '<span class="text-amber-600">Original file loaded.</span>';
    }
}

async function handleClientPaymentSubmit(e, invoiceId) {
    e.preventDefault();
    const btn = document.getElementById('btn-submit-payment-proof');
    btn.disabled = true;
    btn.textContent = 'Submitting...';

    const amount = parseFloat(document.getElementById('cps-amount').value);
    const paymentMethod = document.getElementById('cps-method').value;
    const bankName = document.getElementById('cps-bank').value.trim();
    const refNumber = document.getElementById('cps-ref').value.trim();
    const checkDate = document.getElementById('cps-check-date').value;
    const notes = document.getElementById('cps-notes').value.trim();

    try {
        const res = await NKB.api('/api/payments/client-submit', {
            method: 'POST',
            body: {
                invoice_id: invoiceId,
                amount,
                payment_method: paymentMethod,
                bank_name: bankName,
                check_number: paymentMethod === 'CHECK' ? refNumber : null,
                check_date: checkDate,
                reference_number: refNumber,
                attachment_data: clientPaymentCompressedData,
                notes
            }
        });

        if (res.success) {
            NKB.showToast(res.message || 'Payment proof submitted successfully!', 'success');
            closeClientPaymentModal();
            loadClientInvoices();
        } else {
            NKB.showToast(res.error || 'Failed to submit payment proof.', 'error');
        }
    } catch (err) {
        NKB.showToast('Server error submitting proof.', 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Submit Payment Proof';
    }
}

// -------------------------------------------------------------
// 7. MY RESERVED BUFFER
// -------------------------------------------------------------
async function loadClientBuffer() {
    const res = await NKB.api('/api/buffer-stock');
    const tbody = document.getElementById('client-table-buffer');

    if (res.success && res.data && res.data.length > 0) {
        tbody.innerHTML = res.data.map(bs => `
            <tr class="hover:bg-slate-50 transition">
                <td class="py-3 px-4 font-bold text-slate-800">${bs.product_name} <span class="text-xs text-slate-400">(${bs.sku})</span></td>
                <td class="py-3 px-4">
                    <button onclick="openViewPOModal('${bs.source_po_id}')" class="font-bold text-indigo-600 hover:underline" title="View Purchase Order Details">
                        ${bs.po_number}
                    </button>
                    <div class="text-[11px] text-slate-400 font-medium">Batch: ${bs.batch_number}</div>
                </td>
                <td class="py-3 px-4 text-slate-600">${NKB.formatDate(bs.date_reserved)}</td>
                <td class="py-3 px-4 font-bold text-slate-700">${NKB.formatNumber(bs.initial_quantity)} pcs</td>
                <td class="py-3 px-4 font-semibold text-purple-700">${NKB.formatNumber(bs.quantity_released)} pcs</td>
                <td class="py-3 px-4 font-extrabold text-emerald-700">${NKB.formatNumber(bs.quantity_remaining)} pcs</td>
                <td class="py-3 px-4">${NKB.renderStatusBadge(bs.status)}</td>
                <td class="py-3 px-4 text-right">
                    <button onclick="openViewPOModal('${bs.source_po_id}')" class="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition inline-block" title="View Purchase Order Details">
                        👁️ View PO
                    </button>
                </td>
            </tr>
        `).join('');
    } else {
        tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-slate-400">No reserved buffer stock in warehouse.</td></tr>`;
    }
}

// -------------------------------------------------------------
// 8. CHANGE PASSWORD MODAL
// -------------------------------------------------------------
function openClientChangePasswordModal() {
    const root = document.getElementById('client-modals-root');
    root.innerHTML = `
        <div class="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in duration-200">
                <div class="flex items-center justify-between pb-4 border-b border-slate-100">
                    <div class="flex items-center gap-2">
                        <span class="text-xl">🔒</span>
                        <h3 class="font-extrabold text-slate-900 text-lg">Change Portal Password</h3>
                    </div>
                    <button onclick="document.getElementById('client-modals-root').innerHTML=''" class="text-slate-400 hover:text-slate-600 font-bold text-lg">&times;</button>
                </div>

                <form id="form-change-password" onsubmit="submitClientChangePassword(event)" class="mt-5 space-y-4 text-xs">
                    <div>
                        <label class="font-bold text-slate-700 block mb-1">Current Password *</label>
                        <input type="password" id="cp-current" required placeholder="Enter current password" class="w-full p-3 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500">
                    </div>
                    <div>
                        <label class="font-bold text-slate-700 block mb-1">New Password (Min. 8 characters) *</label>
                        <input type="password" id="cp-new" required minlength="8" placeholder="Enter new strong password" class="w-full p-3 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500">
                    </div>
                    <div>
                        <label class="font-bold text-slate-700 block mb-1">Confirm New Password *</label>
                        <input type="password" id="cp-confirm" required minlength="8" placeholder="Re-type new password" class="w-full p-3 border border-slate-300 rounded-xl text-sm focus:ring-2 focus:ring-amber-500">
                    </div>

                    <div id="cp-error" class="hidden p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 font-semibold"></div>

                    <div class="pt-3 flex gap-3">
                        <button type="button" onclick="document.getElementById('client-modals-root').innerHTML=''" class="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition">
                            Cancel
                        </button>
                        <button type="submit" id="btn-cp-submit" class="flex-1 py-2.5 bg-amber-600 hover:bg-amber-500 text-white font-extrabold rounded-xl shadow-lg transition">
                            Update Password
                        </button>
                    </div>
                </form>
            </div>
        </div>
    `;
}

async function submitClientChangePassword(e) {
    e.preventDefault();
    const currentPass = document.getElementById('cp-current').value;
    const newPass = document.getElementById('cp-new').value;
    const confirmPass = document.getElementById('cp-confirm').value;
    const errEl = document.getElementById('cp-error');
    const btn = document.getElementById('btn-cp-submit');

    errEl.classList.add('hidden');

    if (newPass !== confirmPass) {
        errEl.textContent = 'New password and confirmation do not match.';
        errEl.classList.remove('hidden');
        return;
    }

    btn.disabled = true;
    btn.textContent = 'Updating...';

    try {
        const res = await NKB.api('/api/auth/change-password', {
            method: 'POST',
            body: JSON.stringify({
                current_password: currentPass,
                new_password: newPass
            })
        });

        if (res.success) {
            NKB.showToast('✅ Password changed successfully!', 'success');
            document.getElementById('client-modals-root').innerHTML = '';
        } else {
            errEl.textContent = res.error || res.message || 'Failed to change password.';
            errEl.classList.remove('hidden');
        }
    } catch (err) {
        errEl.textContent = err.message || 'Error occurred while updating password.';
        errEl.classList.remove('hidden');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Update Password';
    }
}
