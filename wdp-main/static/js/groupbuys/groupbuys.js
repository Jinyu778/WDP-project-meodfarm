/* ─── Global State ───────────────────────────────────────────────────── */
let storage = localStorage.getItem('user_id') ? localStorage : sessionStorage;
let currentUser = {
    id: parseInt(storage.getItem('user_id')),
    role: storage.getItem('role'),
    name: storage.getItem('name'),
};

let currentPage = 1;
let totalPages = 1;
const itemsPerPage = 9;
let allGroupbuys = [];
let filteredGroupbuys = [];

const state = {
    _permissions: [],
    get permissions() {
        return this._permissions;
    },
    set permissions(newValues) {
        this._permissions = newValues || [];
        displayGroupbuys();
    }
};


/* ─── Init ───────────────────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('permissions_loaded', () => state.permissions = window.AVAILABLE_PERMISSIONS);

    const form = document.getElementById('createGroupbuyForm');
    if (form) form.addEventListener('submit', createGroupbuy);

    const startDateInput = document.getElementById('gbStartDate');
    if (startDateInput) {
        startDateInput.min = formatLocalDT(new Date());
        startDateInput.addEventListener('blur', () => {
            const bufferTime = new Date(new Date().getTime() - 60000);
            if (new Date(startDateInput.value) <= bufferTime) {
                showToast('Start date cannot be earlier than current time.', 'error');
                startDateInput.value = formatLocalDT(new Date());
            }
        });
    }

    const endDateInput = document.getElementById('gbEndDate');
    if (endDateInput) {
        endDateInput.min = formatLocalDT(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
        endDateInput.addEventListener('blur', () => {
            if (!startDateInput) return;
            const startDate = new Date(startDateInput.value);
            const endDate = new Date(endDateInput.value);
            const daysDiff = (endDate - startDate) / (1000 * 60 * 60 * 24);
            if (daysDiff < 3) {
                showToast('Groupbuy duration must last at least 3 days', 'error');
                endDateInput.value = formatLocalDT(new Date(startDate.getTime() + 3 * 24 * 60 * 60 * 1000));
            }
        });
    }

    const groupbuysGrid = document.getElementById('groupbuysGrid');
    if (groupbuysGrid) loadGroupbuys(window.ACTIVE_TAB);
});


/* ─── Load Groupbuys ─────────────────────────────────────────────────── */
async function loadGroupbuys(active_tab, silent = false) {
    if (!silent) showLoading(true);
    let endpoint = `/api/groupbuys`;
    if (active_tab === 'my') endpoint = `/api/groupbuys/my`;

    try {
        const response = await fetch(endpoint);
        const data = await response.json();

        if (data.data) {
            allGroupbuys = data.data || [];
            filterGroupbuys();
            if (!silent) showToast(`Loaded ${allGroupbuys.length} groupbuys`, 'success');
        } else {
            if (!silent) showToast(data.error || 'Failed to load groupbuys', 'error');
            displayEmptyState();
        }
    } catch (error) {
        console.error('Error loading groupbuys:', error);
        if (!silent) showToast('Error connecting to server', 'error');
        displayEmptyState();
    } finally {
        if (!silent) showLoading(false);
    }
}


/* ─── Empty State ────────────────────────────────────────────────────── */
function displayEmptyState() {
    const container = document.getElementById('groupbuysGrid');
    if (container) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1; text-align: center; padding: 50px; background: white; border-radius: 10px;">
                <h3 style="color: #333; margin-bottom: 10px;">No Groupbuys Yet</h3>
                <p style="color: #666;">Be the first to create a groupbuy! Click "Create New" to get started.</p>
            </div>
        `;
    }
    const pageInfo = document.getElementById('pageInfo');
    if (pageInfo) pageInfo.textContent = 'Page 0 of 0';
}


/* ─── Filter ─────────────────────────────────────────────────────────── */
function filterGroupbuys() {
    const statusFilter = document.getElementById('statusFilter');
    const searchInput = document.getElementById('searchInput');
    const statusValue = statusFilter ? statusFilter.value : '';
    const searchText = searchInput ? searchInput.value.toLowerCase() : '';

    filteredGroupbuys = allGroupbuys.filter(gb => {
        const matchesStatus = !statusValue || gb.status === statusValue;
        const matchesSearch = !searchText ||
            (gb.title && gb.title.toLowerCase().includes(searchText)) ||
            (gb.description && gb.description.toLowerCase().includes(searchText));
        return matchesStatus && matchesSearch;
    });

    totalPages = Math.max(1, Math.ceil(filteredGroupbuys.length / itemsPerPage));
    currentPage = 1;
    displayGroupbuys();
}


/* ─── Display Grid ───────────────────────────────────────────────────── */
function displayGroupbuys() {
    const container = document.getElementById('groupbuysGrid');
    if (!container) return;

    const start = (currentPage - 1) * itemsPerPage;
    const end = start + itemsPerPage;
    const pageGroupbuys = filteredGroupbuys.slice(start, end);

    if (pageGroupbuys.length === 0) {
        displayEmptyState();
        return;
    }

    container.innerHTML = pageGroupbuys.map(gb => createGroupbuyCard(gb)).join('');
    lucide.createIcons();

    const pageInfo = document.getElementById('pageInfo');
    if (pageInfo) pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
}


/* ─── Card Renderer ──────────────────────────────────────────────────── */
function createGroupbuyCard(gb) {
    const memberCount = gb.current_member_count || 0;
    const minSize = gb.minimum_group_size || 10;
    const memberProgress = (memberCount / minSize) * 100;
    const discountRate = parseFloat(gb.discount_base) || 0;
    const status = getDisplayStatus(gb);
    const timeInfo = getTimeInfo(gb);
    const totalSpend = parseFloat(gb.total_spend) || 0;

    const isAdminOrStaff = currentUser.role === 'Admin' || currentUser.role === 'Staff';

    const minSpendType = gb.minimum_spend_type || 'none';
    const minSpendValue = parseFloat(gb.minimum_spend_value) || 0;

    let isMinSpendMet = false;
    let spendProgress = 0;
    let spendLabel = '';

    if (minSpendType === 'spend' && minSpendValue > 0) {
        spendProgress = (totalSpend / minSpendValue) * 100;
        isMinSpendMet = totalSpend >= minSpendValue;
        spendLabel = `$${totalSpend.toFixed(2)} / $${minSpendValue.toFixed(2)}`;
    } else if (minSpendType === 'quantity' && minSpendValue > 0) {
        const totalQuantity = gb.total_quantity || memberCount;
        spendProgress = (totalQuantity / minSpendValue) * 100;
        isMinSpendMet = totalQuantity >= minSpendValue;
        spendLabel = `${totalQuantity} / ${minSpendValue} items`;
    }

    const effectiveDiscount = discountRate;

    return `
        <div class="groupbuy-card">
            <div class="card-header">
                <h3 class="card-title">${escapeHtml(gb.title)}</h3>
                <span class="status-badge status-${status.toLowerCase().replace(' ', '-')}">
                    ${status}
                </span>
            </div>

            <p class="card-description">${escapeHtml(gb.description || 'No description provided.')}</p>

            <div class="card-meta">
                <span class="meta-tag"><i data-lucide="user-star"></i> ${escapeHtml(gb.leader_name || 'Unknown')}</span>
                <span class="meta-tag"><i data-lucide="users"></i> ${memberCount} member${memberCount !== 1 ? 's' : ''}</span>
                <span class="meta-tag"><i data-lucide="circle-dollar-sign"></i> $${totalSpend.toFixed(2)}</span>
                <span class="meta-tag"><i data-lucide="timer"></i> ${timeInfo}</span>
            </div>

            ${isAdminOrStaff ? `
            <div class="progress-section">
                <div class="progress-bar-container">
                    <div class="progress-bar" style="width: ${Math.min(memberProgress, 100)}%">
                        ${Math.round(memberProgress)}%
                    </div>
                </div>
                <div class="progress-text">
                    ${memberCount} / ${minSize} members
                    <div>
                    ${memberProgress >= 100 ? '<i data-lucide="circle-check"></i> Minimum Met!' : ''}
                    </div>
                </div>

                ${minSpendType !== 'none' && minSpendValue > 0 ? `
                <div class="spend-progress-section">
                    <div class="spend-progress-label">
                        ${minSpendType === 'spend' ? 'Minimum Spend Progress' : 'Minimum Quantity Progress'}
                    </div>
                    <div class="spend-progress-bar-container">
                        <div class="spend-progress-bar ${isMinSpendMet ? 'met' : ''}" style="width: ${Math.min(spendProgress, 100)}%">
                            ${Math.round(spendProgress)}%
                        </div>
                    </div>
                    <div class="progress-text" style="margin-top: 5px;">
                        ${spendLabel}
                        ${isMinSpendMet ? '<span style="color: var(--success-color);"><i data-lucide="circle-check"></i> Target Met!</span>' : ''}
                    </div>
                </div>
                ` : ''}

                ${effectiveDiscount > 0 ? `
                    <div class="discount-badge">
                        <i class='bi bi-cash-coin'></i> ${effectiveDiscount}% discount applied!
                    </div>
                ` : ''}
            </div>
            ` : ''}

            <div class="card-actions">
                <div class="dropdown">
                    <button class="btn btn-view dropdown-toggle text-center" onclick="toggleDropdown(this)">
                        Actions
                    </button>
                    <div class="dropdown-menu">
                        <button class="dropdown-item" onclick="viewGroupbuyDetails(${gb.groupbuy_id})">
                            <i data-lucide="eye"></i> View Details
                        </button>
                        ${canManageGroupbuy(gb) ? `
                            <button class="dropdown-item" onclick="openEditModal(${gb.groupbuy_id})">
                                <i data-lucide="pencil"></i> Edit
                            </button>
                            <div class="dropdown-divider"></div>
                            <button class="dropdown-item dropdown-item-danger" onclick="openDeleteModal(${gb.groupbuy_id}, '${escapeHtml(gb.title).replace(/'/g, "\\'")}')">
                                <i data-lucide="trash-2"></i> Delete
                            </button>
                        ` : ''}
                    </div>
                </div>
                ${canManageGroupbuy(gb) ? `
                    <button class="btn btn-manage" onclick="openMembersModal(${gb.groupbuy_id})">
                        Members
                    </button>
                ` : ''}
                ${canFinalizeGroupbuy(gb) ? `
                    <button class="btn btn-finalize" onclick="finalizeGroupbuy(${gb.groupbuy_id})">
                        Finalize
                    </button>
                ` : ''}
            </div>
        </div>
    `;
}


/* ─── View Details ───────────────────────────────────────────────────── */
async function viewGroupbuyDetails(groupbuyId) {
    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys/${groupbuyId}`);
        const data = await response.json();

        if (data.data) {
            displayGroupbuyDetails(data.data);
        } else {
            showToast(data.error || 'Failed to load details', 'error');
        }
    } catch (error) {
        console.error('Error loading details:', error);
        showToast('Error connecting to server', 'error');
    } finally {
        showLoading(false);
    }
}

function displayGroupbuyDetails(gb) {
    const discountRate = parseFloat(gb.discount_base) || 0;
    const shareLink = `${window.location.origin}/join/${gb.share_link}`;
    const status = gb.status || 'Active';
    const totalSpend = parseFloat(gb.total_spend) || 0;
    const isAdminOrStaff = currentUser.role === 'Admin' || currentUser.role === 'Staff';

    const detailsHTML = `
        <div class="detail-section">
            <h2>${escapeHtml(gb.title)}</h2>
            <span class="status-badge status-${status.toLowerCase().replace(' ', '-')}">
                ${status}
            </span>
        </div>

        <div class="detail-section">
            <h3>Basic Information</h3>
            <div class="detail-grid">
                <div class="detail-item">
                    <span class="detail-label">Leader</span>
                    <span class="detail-value">${escapeHtml(gb.leader_name || 'N/A')}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Start Date</span>
                    <span class="detail-value">${formatDate(gb.start_datetime)}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">End Date</span>
                    <span class="detail-value">${formatDate(gb.end_datetime)}</span>
                </div>
                ${isAdminOrStaff ? `
                <div class="detail-item">
                    <span class="detail-label">Minimum Group Size</span>
                    <span class="detail-value">${gb.minimum_group_size || 10}</span>
                </div>
                ` : ''}
            </div>
        </div>

        <div class="detail-section">
            <h3>Progress</h3>
            <div class="detail-grid">
                <div class="detail-item">
                    <span class="detail-label">Current Members</span>
                    <span class="detail-value">${gb.current_member_count || 0}${isAdminOrStaff ? ` / ${gb.minimum_group_size || 10}` : ''}</span>
                </div>
                <div class="detail-item">
                    <span class="detail-label">Total Spend</span>
                    <span class="detail-value">$${totalSpend.toFixed(2)}</span>
                </div>
                ${isAdminOrStaff ? `
                <div class="detail-item">
                    <span class="detail-label">Base Discount</span>
                    <span class="detail-value">${discountRate}%</span>
                </div>
                ` : ''}
            </div>
        </div>

        <div class="detail-section">
            <h3>Share Link</h3>
            <div class="share-link-container">
                <input type="text" class="share-link" id="shareLink" value="${shareLink}" readonly>
                <button class="btn-copy" onclick="copyShareLink()">Copy</button>
            </div>
        </div>

        <div class="detail-section">
            <h3>Description</h3>
            <p>${escapeHtml(gb.description || 'No description provided.')}</p>
        </div>
    `;

    const detailsContainer = document.getElementById('groupbuyDetails');
    if (detailsContainer) detailsContainer.innerHTML = detailsHTML;
    openModal('detailsModal');
}


/* ─── Create Groupbuy ────────────────────────────────────────────────── */
async function createGroupbuy(event) {
    event.preventDefault();

    const title = document.getElementById('gbTitle').value.trim();
    const description = document.getElementById('gbDescription').value.trim();
    const leaderName = document.getElementById('gbLeaderName').value.trim();
    const startDate = document.getElementById('gbStartDate').value;
    const endDate = document.getElementById('gbEndDate').value;

    const minSizeEl = document.getElementById('gbMinSize');
    const spendTypeEl = document.getElementById('gbSpendType');
    const spendValueEl = document.getElementById('gbSpendValue');
    const discountBaseEl = document.getElementById('gbDiscountBase');

    const minSize = minSizeEl ? minSizeEl.value : 10;
    const spendType = spendTypeEl ? spendTypeEl.value : 'none';
    const spendValue = spendValueEl ? spendValueEl.value : 0;
    const discountBase = discountBaseEl ? discountBaseEl.value : 0;

    if (!title || !description || !leaderName || !startDate || !endDate) {
        showToast('Please fill in all required fields', 'error');
        return;
    }

    const startDatetime = formatDBDT(startDate);
    const endDatetime = formatDBDT(endDate);

    const start = new Date(startDate);
    const end = new Date(endDate);
    const daysDiff = (end - start) / (1000 * 60 * 60 * 24);

    if (daysDiff < 3) {
        showToast('Duration must be greater than 3 days', 'error');
        return;
    }

    const buffer = new Date(new Date().getTime() - 10 * 60000);
    if (start <= buffer) {
        showToast('Start date must be in the future', 'error');
        return;
    }

    const formData = {
        title: title,
        description: description,
        created_by_user_id: currentUser.id,
        leader_id: currentUser.id,
        leader_name: leaderName,
        start_datetime: startDatetime,
        end_datetime: endDatetime,
        minimum_group_size: parseInt(minSize) || 10,
        minimum_spend_type: spendType,
        minimum_spend_value: parseFloat(spendValue) || 0,
        discount_base: parseFloat(discountBase) || 0,
    };

    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(formData)
        });

        const data = await response.json();

        if (response.ok && data.groupbuy_id) {
            showToast(data.message || 'Groupbuy created successfully!', 'success');
            resetForm();
            setTimeout(() => {
                if (data.redirect_url) {
                    window.location.href = data.redirect_url;
                } else {
                    window.location.href = '/groupbuys/my';
                }
            }, 1000);
        } else {
            showToast(data.error || 'Failed to create groupbuy', 'error');
        }
    } catch (error) {
        console.error('Error creating groupbuy:', error);
        showToast('Error connecting to server: ' + error.message, 'error');
    } finally {
        showLoading(false);
    }
}

function resetForm() {
    const form = document.getElementById('createGroupbuyForm');
    if (form) form.reset();

    const minSizeInput = document.getElementById('gbMinSize');
    const discountInput = document.getElementById('gbDiscountBase');
    const spendInput = document.getElementById('gbSpendValue');

    if (minSizeInput) minSizeInput.value = 10;
    if (discountInput) discountInput.value = 0;
    if (spendInput) spendInput.value = 0;
}


/* ─── Members Modal ──────────────────────────────────────────────────── */
async function openMembersModal(groupbuyId) {
    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys/${groupbuyId}/members`);
        const data = await response.json();

        if (data.data) {
            displayMembersModal(data.data, groupbuyId);
        } else {
            showToast(data.error || 'Failed to load members', 'error');
        }
    } catch (error) {
        console.error('Error loading members:', error);
        showToast('Error connecting to server', 'error');
    } finally {
        showLoading(false);
    }
}

function displayMembersModal(members, groupbuyId) {
    const membersHTML = `
        <div class="members-table">
            ${createDetailedMembersTable(members, groupbuyId)}
        </div>
    `;
    const membersList = document.getElementById('membersList');
    if (membersList) membersList.innerHTML = membersHTML;
    openModal('membersModal');
}

function createDetailedMembersTable(members, groupbuyId) {
    if (!members || members.length === 0) {
        return '<p style="text-align: center; color: #666; padding: 20px;">No members yet</p>';
    }

    return `
        <table class="members-table">
            <thead>
                <tr>
                    <th>Name</th>
                    <th>Join Date</th>
                    <th>Actions</th>
                </tr>
            </thead>
            <tbody>
                ${members.map(member => `
                    <tr>
                        <td>${escapeHtml(member.member_nickname || 'Unknown')}</td>
                        <td>${formatDate(member.join_datetime)}</td>
                        <td>
                            <button
                                class="btn-kick"
                                onclick="kickMember(${groupbuyId}, ${member.member_id})"
                                ${!member.can_be_kicked ? 'disabled title="Cannot kick the leader"' : ''}>
                                ${member.can_be_kicked ? 'Kick' : 'Leader'}
                            </button>
                        </td>
                    </tr>
                `).join('')}
            </tbody>
        </table>
    `;
}

async function kickMember(groupbuyId, memberId) {
    if (!confirm('Are you sure you want to kick this member? Their unconfirmed cart items will be removed.'))
        return;

    try {
        const response = await fetch('/api/groupbuys/' + groupbuyId + '/members/' + memberId, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' }
        });

        if (response.ok) {
            showToast('Member kicked successfully', 'success');
            openMembersModal(groupbuyId);
            loadGroupbuys(window.ACTIVE_TAB, true);
        } else {
            const data = await response.json();
            showToast(data.error || 'Failed to kick member', 'error');
        }
    } catch (error) {
        console.error('Error kicking member:', error);
        showToast('Error connecting to server', 'error');
    }
}


/* ─── Finalize ───────────────────────────────────────────────────────── */
async function finalizeGroupbuy(groupbuyId) {
    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys/${groupbuyId}/finalize-preview`);
        const result = await response.json();

        if (!response.ok) {
            showToast(result.error || 'Failed to load finalize preview', 'error');
            return;
        }

        const data = result.data;
        document.getElementById('finalizeGroupbuyId').value = groupbuyId;

        // Summary header
        document.getElementById('finalizeSummaryHeader').innerHTML = `
            <div class="finalize-info-grid">
                <div class="finalize-info-item">
                    <span class="finalize-info-label">Groupbuy</span>
                    <span class="finalize-info-value">${escapeHtml(data.groupbuy.title)}</span>
                </div>
                <div class="finalize-info-item">
                    <span class="finalize-info-label">Members</span>
                    <span class="finalize-info-value">${data.groupbuy.member_count}</span>
                </div>
                <div class="finalize-info-item">
                    <span class="finalize-info-label">Total Orders</span>
                    <span class="finalize-info-value">${data.total_orders}</span>
                </div>
                <div class="finalize-info-item">
                    <span class="finalize-info-label">Total Items</span>
                    <span class="finalize-info-value">${data.total_items}</span>
                </div>
            </div>
        `;

        // Orders by member
        const membersContainer = document.getElementById('finalizeMemberOrders');

        if (data.members.length === 0) {
            membersContainer.innerHTML = `
                <div style="text-align: center; padding: 30px; color: #666;">
                    <p>No orders have been placed in this groupbuy yet.</p>
                </div>
            `;
        } else {
            membersContainer.innerHTML = data.members.map(member => `
                <div class="finalize-member-card">
                    <div class="finalize-member-header">
                        <span class="finalize-member-name">
                            <i data-lucide="user" style="width: 16px; height: 16px;"></i>
                            ${escapeHtml(member.member_nickname)}
                        </span>
                        <span class="finalize-member-subtotal">$${member.subtotal.toFixed(2)}</span>
                    </div>
                    <table class="finalize-order-table">
                        <thead>
                            <tr>
                                <th>Product</th>
                                <th style="text-align: center;">Qty</th>
                                <th style="text-align: right;">Unit Price</th>
                                <th style="text-align: right;">Total</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${member.items.map(item => `
                                <tr>
                                    <td>${escapeHtml(item.product_name)}</td>
                                    <td style="text-align: center;">${item.quantity}</td>
                                    <td style="text-align: right;">$${item.price.toFixed(2)}</td>
                                    <td style="text-align: right;">$${item.line_total.toFixed(2)}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `).join('');
        }

        // Grand total
        const discount = data.groupbuy.discount_base || 0;
        const discountAmount = data.grand_total * (discount / 100);
        const finalTotal = data.grand_total - discountAmount;

        document.getElementById('finalizeGrandTotal').innerHTML = `
            <div class="finalize-totals">
                <div class="finalize-total-row">
                    <span>Subtotal</span>
                    <span>$${data.grand_total.toFixed(2)}</span>
                </div>
                ${discount > 0 ? `
                <div class="finalize-total-row finalize-discount-row">
                    <span>Discount (${discount}%)</span>
                    <span>-$${discountAmount.toFixed(2)}</span>
                </div>
                ` : ''}
                <div class="finalize-total-row finalize-grand-row">
                    <span>Grand Total</span>
                    <span>$${finalTotal.toFixed(2)}</span>
                </div>
            </div>
        `;

        openModal('finalizeModal');
        lucide.createIcons();

    } catch (error) {
        console.error('Error loading finalize preview:', error);
        showToast('Error connecting to server', 'error');
    } finally {
        showLoading(false);
    }
}

async function confirmFinalizeGroupbuy() {
    const groupbuyId = document.getElementById('finalizeGroupbuyId').value;

    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys/${groupbuyId}/finalize`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        });

        const data = await response.json();

        if (response.ok) {
            showToast(`Groupbuy finalized successfully! ${data.orders_confirmed || 0} orders confirmed.`, 'success');
            closeModal('finalizeModal');
            loadGroupbuys(window.ACTIVE_TAB, true);
        } else {
            showToast(data.error || 'Failed to finalize groupbuy', 'error');
        }
    } catch (error) {
        console.error('Error finalizing groupbuy:', error);
        showToast('Error connecting to server', 'error');
    } finally {
        showLoading(false);
    }
}


/* ─── Edit Modal ─────────────────────────────────────────────────────── */
async function openEditModal(groupbuyId) {
    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys/${groupbuyId}`);
        const result = await response.json();

        if (!result.data) {
            showToast('Failed to load groupbuy', 'error');
            return;
        }

        const gb = result.data;
        const isLeader = gb.is_leader;
        const canEditAsAdminStaff = currentUser.role === 'Admin' || currentUser.role === 'Staff';
        const isMemberOnly = !canEditAsAdminStaff && !isLeader;

        document.getElementById('editGroupbuyId').value = groupbuyId;

        // Populate common fields
        document.getElementById('editTitle').value = gb.title || '';
        document.getElementById('editDescription').value = gb.description || '';
        document.getElementById('editEndDate').value = formatLocalDT(gb.end_datetime);

        // Reset all fields to editable first
        document.getElementById('editTitle').disabled = false;
        document.getElementById('editDescription').disabled = false;
        document.getElementById('editEndDate').disabled = false;

        // Get all toggle sections
        const adminStaffFields = document.getElementById('editAdminStaffFields');
        const discountBaseGroup = document.getElementById('editDiscountBaseGroup');
        const leaderReadOnlyFields = document.getElementById('leaderReadOnlyFields');
        const memberViewOnlySection = document.getElementById('memberViewOnlySection');
        const editStatusGroup = document.getElementById('editStatusGroup');
        const editStartDateRow = document.getElementById('editStartDateRow');
        const editSubmitBtn = document.getElementById('editSubmitBtn');

        if (isMemberOnly) {
            // ── Member: View only ──
            document.getElementById('editTitle').disabled = true;
            document.getElementById('editDescription').disabled = true;
            document.getElementById('editEndDate').disabled = true;

            if (adminStaffFields) adminStaffFields.style.display = 'none';
            if (discountBaseGroup) discountBaseGroup.style.display = 'none';
            if (editStatusGroup) editStatusGroup.style.display = 'none';
            if (editStartDateRow) editStartDateRow.style.display = 'none';
            if (leaderReadOnlyFields) leaderReadOnlyFields.style.display = 'none';
            if (memberViewOnlySection) memberViewOnlySection.style.display = 'block';
            if (editSubmitBtn) editSubmitBtn.style.display = 'none';

        } else if (isLeader && !canEditAsAdminStaff) {
            // ── Leader: Can edit title, description, end date ──
            if (adminStaffFields) adminStaffFields.style.display = 'none';
            if (discountBaseGroup) discountBaseGroup.style.display = 'none';
            if (editStatusGroup) editStatusGroup.style.display = 'none';
            if (editStartDateRow) editStartDateRow.style.display = 'none';
            if (memberViewOnlySection) memberViewOnlySection.style.display = 'none';
            if (editSubmitBtn) editSubmitBtn.style.display = '';

            // Show read-only fields for admin-only data
            if (leaderReadOnlyFields) {
                leaderReadOnlyFields.style.display = 'block';
                document.getElementById('readOnlyDiscountBase').textContent = `${gb.discount_base || 0}%`;
                document.getElementById('readOnlyMinSize').textContent = gb.minimum_group_size || 10;
                const spendTypeMap = { 'none': 'None', 'spend': 'Minimum Spend ($)', 'quantity': 'Minimum Quantity' };
                document.getElementById('readOnlySpendType').textContent = spendTypeMap[gb.minimum_spend_type] || 'None';
                document.getElementById('readOnlySpendValue').textContent = gb.minimum_spend_value || 0;
                document.getElementById('readOnlyStatus').textContent = gb.status || 'Active';
            }

        } else if (canEditAsAdminStaff) {
            // ── Admin/Staff: Full edit ──
            if (leaderReadOnlyFields) leaderReadOnlyFields.style.display = 'none';
            if (memberViewOnlySection) memberViewOnlySection.style.display = 'none';
            if (editSubmitBtn) editSubmitBtn.style.display = '';

            // Show admin fields
            if (adminStaffFields) adminStaffFields.style.display = 'block';
            if (discountBaseGroup) discountBaseGroup.style.display = 'block';
            if (editStatusGroup) editStatusGroup.style.display = 'block';
            if (editStartDateRow) editStartDateRow.style.display = 'grid';

            // Populate admin fields
            document.getElementById('editDiscountBase').value = gb.discount_base || 0;
            document.getElementById('editSpendType').value = gb.minimum_spend_type || 'none';
            document.getElementById('editSpendValue').value = gb.minimum_spend_value || 0;
            document.getElementById('editStatus').value = gb.status || 'Active';
            document.getElementById('editStartDate').value = formatLocalDT(gb.start_datetime);

            const minSizeEl = document.getElementById('editMinSize');
            if (minSizeEl) minSizeEl.value = gb.minimum_group_size || 10;
        }

        openModal('editModal');
        lucide.createIcons();

    } catch (error) {
        console.error('Error loading groupbuy:', error);
        showToast('Failed to load groupbuy', 'error');
    } finally {
        showLoading(false);
    }
}


async function submitEditGroupbuy(event) {
    event.preventDefault();

    const groupbuyId = document.getElementById('editGroupbuyId').value;
    const title = document.getElementById('editTitle').value.trim();
    const description = document.getElementById('editDescription').value.trim();
    const endDatetime = document.getElementById('editEndDate').value;

    if (!title) {
        showToast('Title is required', 'error');
        return;
    }

    if (!endDatetime) {
        showToast('End date is required', 'error');
        return;
    }

    // Build payload with leader-allowed fields
    const payload = {
        title: title,
        description: description,
        end_datetime: formatDBDT(endDatetime)
    };

    // Only include admin/staff fields if user is Admin/Staff
    const canEditAsAdminStaff = currentUser.role === 'Admin' || currentUser.role === 'Staff';

    if (canEditAsAdminStaff) {
        const statusEl = document.getElementById('editStatus');
        if (statusEl) payload.status = statusEl.value;

        const discountBaseEl = document.getElementById('editDiscountBase');
        if (discountBaseEl) payload.discount_base = parseFloat(discountBaseEl.value) || 0;

        const spendTypeEl = document.getElementById('editSpendType');
        if (spendTypeEl) payload.minimum_spend_type = spendTypeEl.value;

        const spendValueEl = document.getElementById('editSpendValue');
        if (spendValueEl) payload.minimum_spend_value = parseFloat(spendValueEl.value) || 0;

        const minSizeEl = document.getElementById('editMinSize');
        if (minSizeEl) payload.minimum_group_size = parseInt(minSizeEl.value) || 10;

        const startDatetime = document.getElementById('editStartDate').value;
        if (startDatetime && document.getElementById('editStartDateRow').style.display !== 'none') {
            payload.start_datetime = formatDBDT(startDatetime);
        }
    }

    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys/${groupbuyId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await response.json();

        if (response.ok) {
            showToast(data.message || 'Groupbuy updated successfully!', 'success');
            closeModal('editModal');
            loadGroupbuys(window.ACTIVE_TAB, true);
        } else {
            showToast(data.error || 'Failed to update groupbuy', 'error');
        }
    } catch (error) {
        console.error('Error updating groupbuy:', error);
        showToast('Error connecting to server', 'error');
    } finally {
        showLoading(false);
    }
}


/* ─── Delete ─────────────────────────────────────────────────────────── */
function openDeleteModal(groupbuyId, groupbuyTitle) {
    document.getElementById('deleteGroupbuyId').value = groupbuyId;
    document.getElementById('deleteGroupbuyName').textContent = groupbuyTitle;
    openModal('deleteModal');
}

async function confirmDeleteGroupbuy() {
    const groupbuyId = document.getElementById('deleteGroupbuyId').value;

    showLoading(true);

    try {
        const response = await fetch(`/api/groupbuys/${groupbuyId}`, {
            method: 'DELETE'
        });

        const data = await response.json();

        if (response.ok) {
            showToast('Groupbuy deleted successfully!', 'success');
            closeModal('deleteModal');
            loadGroupbuys(window.ACTIVE_TAB, true);
        } else {
            showToast(data.error || 'Failed to delete groupbuy', 'error');
        }
    } catch (error) {
        console.error('Error deleting groupbuy:', error);
        showToast('Error connecting to server', 'error');
    } finally {
        showLoading(false);
    }
}


/* ─── Utility: Date / Time ───────────────────────────────────────────── */
function parseServerDate(dateInput) {
    if (!dateInput) return new Date(NaN);
    if (dateInput instanceof Date) return dateInput;

    const s = String(dateInput).trim();
    if (s.endsWith('GMT') || s.endsWith('UTC'))
        return new Date(s);

    if (/^\d{4}/.test(s)) {
        let iso = s;
        if (!iso.includes('T')) iso = iso.replace(' ', 'T');
        if (!iso.endsWith('Z') && !iso.includes('+') && !/\d{2}-\d{2}$/.test(iso))
            iso += 'Z';
        return new Date(iso);
    }
    return new Date(s);
}

function formatDate(dateInput) {
    if (!dateInput) return 'N/A';
    const date = parseServerDate(dateInput);
    if (isNaN(date.getTime())) return 'Invalid Date';

    return date.toLocaleDateString('en-GB', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
}

function formatLocalDT(dateInput) {
    const date = parseServerDate(dateInput);
    if (!date || isNaN(date.getTime())) return '';

    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDBDT(datetimeLocalValue) {
    if (!datetimeLocalValue) return null;
    const d = new Date(datetimeLocalValue);
    return d.toISOString().slice(0, 19).replace('T', ' ');
}

function calculateDaysRemaining(endDate) {
    if (!endDate) return 0;
    const now = new Date();
    const end = parseServerDate(endDate);
    const diff = end - now;
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    return days > 0 ? days : 0;
}

function hasGroupbuyStarted(startDate) {
    if (!startDate) return true;
    return new Date() >= parseServerDate(startDate);
}

function getDisplayStatus(gb) {
    const status = gb.status || 'Active';
    if (status === 'Active' && !hasGroupbuyStarted(gb.start_datetime)) {
        return 'Upcoming';
    }
    return status;
}

function getTimeInfo(gb) {
    const now = new Date();
    const start = parseServerDate(gb.start_datetime);
    const end = parseServerDate(gb.end_datetime);

    if (gb.status === 'Active' && now < start) {
        const days = Math.ceil((start - now) / (1000 * 60 * 60 * 24));
        return `Starts in ${days} day${days !== 1 ? 's' : ''}`;
    }
    if (gb.status === 'Finalised' || gb.status === 'Completed') {
        return 'Ended';
    }
    const days = calculateDaysRemaining(gb.end_datetime);
    return `${days} day${days !== 1 ? 's' : ''} left`;
}


/* ─── Utility: Permissions ───────────────────────────────────────────── */
function canManageGroupbuy(gb) {
    if (state.permissions.includes('groupbuy.manage')) return true;
    if (gb.is_leader) return true;
    return false;
}

function canFinalizeGroupbuy(gb) {
    if (gb.status === 'Finalised' || gb.status === 'Cancelled' || gb.status === 'Completed') return false;
    if (state.permissions.includes('groupbuy.finalize')) return true;
    if (gb.is_leader) return true;
    return false;
}

function isAdminOrStaff() {
    return currentUser.role === 'Admin' || currentUser.role === 'Staff';
}

function isGroupbuyLeader(groupbuy) {
    return groupbuy && groupbuy.leader_id && groupbuy.leader_id === currentUser.id;
}


/* ─── Utility: General ───────────────────────────────────────────────── */
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function copyShareLink() {
    const input = document.getElementById('shareLink');
    if (input) {
        input.select();
        input.setSelectionRange(0, 99999);
        navigator.clipboard.writeText(input.value).then(() => {
            showToast('Share link copied to clipboard!', 'success');
        }).catch(() => {
            document.execCommand('copy');
            showToast('Share link copied to clipboard!', 'success');
        });
    }
}


/* ─── Pagination ─────────────────────────────────────────────────────── */
function previousPage() {
    if (currentPage > 1) {
        currentPage--;
        displayGroupbuys();
    }
}

function nextPage() {
    if (currentPage < totalPages) {
        currentPage++;
        displayGroupbuys();
    }
}


/* ─── Modals ─────────────────────────────────────────────────────────── */
function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.add('show');
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) modal.classList.remove('show');
}

window.onclick = function (event) {
    if (event.target.classList.contains('modal')) {
        event.target.classList.remove('show');
    }
};


/* ─── Dropdown ───────────────────────────────────────────────────────── */
function toggleDropdown(btn) {
    event.stopPropagation();
    const menu = btn.nextElementSibling;
    document.querySelectorAll('.groupbuy-card .dropdown-menu.show').forEach(m => {
        if (m !== menu) m.classList.remove('show');
    });
    menu.classList.toggle('show');
    lucide.createIcons();
}

document.addEventListener('click', () => {
    document.querySelectorAll('.groupbuy-card .dropdown-menu.show').forEach(m => m.classList.remove('show'));
});


/* ─── Loading & Toast ────────────────────────────────────────────────── */
function showLoading(show) {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) {
        if (show) overlay.classList.add('show');
        else overlay.classList.remove('show');
    }
}

function showToast(message, type = 'info') {
    const toast = document.getElementById('toast');
    if (toast) {
        toast.textContent = message;
        toast.className = `toast ${type} show`;
        setTimeout(() => toast.classList.remove('show'), 3000);
    } else {
        console.log(`[${type.toUpperCase()}] ${message}`);
    }
}