let auditLogs = [];
let lastRefresh = null;

function formatDate(value) {
    if (!value) return 'Unknown time';
    let date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString();
}

function humanizeDetails(details) {
    if (!details) return null;
    if (typeof details === 'string') return [{ key: 'details', value: details }];

    if (Array.isArray(details)) {
        return details.map((item, index) => ({ key: `item_${index + 1}`, value: JSON.stringify(item) }));
    }

    return Object.keys(details).map(key => {
        let value = details[key];
        if (typeof value === 'object' && value !== null) {
            value = JSON.stringify(value);
        }
        return { key, value };
    });
}

function renderSummary(count) {
    const summary = document.getElementById('auditSummary');
    if (!summary) return;

    let timeLabel = lastRefresh ? lastRefresh.toLocaleTimeString() : 'just now';
    summary.innerHTML = `
        <span class="summary-pill">${count} events</span>
        <span class="summary-pill">Last refresh ${timeLabel}</span>
    `;
}

function renderActions(logs) {
    const actionFilter = document.getElementById('actionFilter');
    if (!actionFilter) return;

    const uniqueActions = Array.from(new Set(logs.map(log => log.action).filter(Boolean))).sort();
    actionFilter.innerHTML = '<option value="all">All Actions</option>';
    uniqueActions.forEach(action => {
        const option = document.createElement('option');
        option.value = action;
        option.textContent = action;
        actionFilter.appendChild(option);
    });
}

function renderLogs(logs) {
    const list = document.getElementById('audit-list');
    if (!list) return;

    list.innerHTML = '';

    if (!logs.length) {
        list.innerHTML = '<div class="audit-empty">No logs match your filters.</div>';
        return;
    }

    logs.forEach(log => {
        const card = document.createElement('div');
        card.className = 'audit-card';

        const header = document.createElement('div');
        header.className = 'audit-card-header';

        const action = document.createElement('div');
        action.className = 'audit-action';
        action.textContent = log.action || 'UNKNOWN_ACTION';

        const meta = document.createElement('div');
        meta.className = 'audit-meta';
        meta.innerHTML = `
            <span><i class="bi bi-person-circle"></i> ${log.display_name || log.email_mask || `User ${log.user_id || 'Unknown'}`}</span>
            <span><i class="bi bi-hash"></i> ${log.user_id ?? 'N/A'}</span>
            <span><i class="bi bi-clock"></i> ${formatDate(log.created_at)}</span>
            <span><i class="bi bi-globe"></i> ${log.ip_address || 'N/A'}</span>
            <span><i class="bi bi-cpu"></i> ${log.user_agent || 'N/A'}</span>
        `;

        header.appendChild(action);
        header.appendChild(meta);

        const detailsWrapper = document.createElement('div');
        detailsWrapper.className = 'audit-details';

        const detailRows = humanizeDetails(log.details);
        if (!detailRows || !detailRows.length) {
            detailsWrapper.textContent = 'No additional details recorded.';
        } else {
            detailRows.forEach(detail => {
                const row = document.createElement('div');
                row.className = 'detail-row';

                const key = document.createElement('span');
                key.className = 'detail-key';
                key.textContent = detail.key;

                const value = document.createElement('span');
                value.textContent = detail.value;

                row.appendChild(key);
                row.appendChild(value);
                detailsWrapper.appendChild(row);
            });
        }

        card.appendChild(header);
        card.appendChild(detailsWrapper);
        list.appendChild(card);
    });
}

function applyFilters() {
    const searchInput = document.getElementById('searchInput');
    const actionFilter = document.getElementById('actionFilter');
    const userFilter = document.getElementById('userFilter');

    const searchValue = searchInput ? searchInput.value.toLowerCase() : '';
    const actionValue = actionFilter ? actionFilter.value : 'all';
    const userValue = userFilter ? userFilter.value.trim() : '';

    let filtered = auditLogs.filter(log => {
        const matchesUser = !userValue || String(log.user_id) === userValue;
        const matchesAction = actionValue === 'all' || log.action === actionValue;

        if (!matchesUser || !matchesAction) return false;

        if (!searchValue) return true;

        const detailString = typeof log.details === 'string' ? log.details : JSON.stringify(log.details || {});
        const combined = [log.action, log.user_id, log.display_name, log.email_mask, log.ip_address, log.user_agent, detailString].join(' ').toLowerCase();

        return combined.includes(searchValue);
    });

    renderSummary(filtered.length);
    renderLogs(filtered);
}

async function fetchLogs() {
    const refreshBtn = document.getElementById('refreshBtn');
    const icon = document.getElementById('refreshBtnIcon');
    icon.classList.add('spinning');
    refreshBtn.setAttribute('disabled', true);
    const limitSelect = document.getElementById('limitSelect');
    const limit = limitSelect ? limitSelect.value : 100;

    const resp = await handleApi(`/api/logs?limit=${limit}`, { method: 'GET' });
    if (!resp) {
        renderLogs([]);
        icon.classList.remove('spinning');
        refreshBtn.removeAttribute('disabled');
        return;
    }

    auditLogs = await resp.json();
    lastRefresh = new Date();

    renderActions(auditLogs);
    applyFilters();
    icon.classList.remove('spinning');
    refreshBtn.removeAttribute('disabled');
}

function bindFilters() {
    const searchInput = document.getElementById('searchInput');
    const actionFilter = document.getElementById('actionFilter');
    const userFilter = document.getElementById('userFilter');
    const limitSelect = document.getElementById('limitSelect');
    const refreshBtn = document.getElementById('refreshBtn');

    [searchInput, actionFilter, userFilter].forEach(el => {
        if (el) {
            el.addEventListener('input', applyFilters);
            el.addEventListener('change', applyFilters);
        }
    });

    if (limitSelect) {
        limitSelect.addEventListener('change', fetchLogs);
    }

    if (refreshBtn) {
        refreshBtn.addEventListener('click', fetchLogs);
    }
}

window.addEventListener('DOMContentLoaded', () => {
    bindFilters();
    fetchLogs();
});
