let targetUserId = null;
let pendingPayload = null;
let allPermissions = [];
let currentOverrides = [];
let initialState = { roleId: null, status: null, permissionsStr: "" };

document.addEventListener('DOMContentLoaded', async () => {
    await Promise.all([fetchRoles(), fetchAllPermissions()]);

    document.getElementById('lookupInput').addEventListener('input', function (e) {
        let text = e.target.value.replace(/[^A-Za-z]/g, '').toUpperCase();
        if (text.length > 8)
            text = text.substring(0, 8);

        if (text.length > 4) {
            e.target.value = text.slice(0, 4) + '-' + text.slice(4);
        } else {
            e.target.value = text;
        }
    });

    document.getElementById('lookupForm').addEventListener('submit', handleLookup);
});

async function handleLookup(e) {
    e.preventDefault();
    let supportId = document.getElementById('lookupInput').value.trim();
    let errorText = document.getElementById('lookup-error-text');
    let errorBox = document.getElementById('lookup-error-box');
    let searchBtn = e.target.querySelector('button[type="submit"]');
    let originalBtnContent = searchBtn.innerHTML;

    errorBox.classList.add('d-none');

    if (!supportId) return;

    searchBtn.disabled = true;
    searchBtn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>';

    try {
        if (supportId.length !== 9) throw new Error("Support ID must be 9 characters.");

        let res = await fetch(`/api/users/lookup?support_id=${encodeURIComponent(supportId)}`);

        if (res.ok) {
            let data = await res.json();
            targetUserId = data.id;

            let currentUserId = parseInt(sessionStorage.getItem('user_id') || localStorage.getItem('user_id'), 10);
            if (targetUserId === currentUserId)
                throw new Error("You cannot edit your own account.");

            document.getElementById('targetUserId').value = data.id;

            let providedSupportId = document.getElementById('lookupInput').value;
            await fetchUserDetails(targetUserId, providedSupportId);

            document.getElementById('editorContainer').classList.remove('d-none');
            document.getElementById('lookupInput').value = '';
        } else {
            if (res.status === 401)
                throw new Error("You are not logged in.");
            if (res.status === 403)
                throw new Error("You do not have permission to access this page.");
            throw new Error("User not found.");
        }
    } catch (err) {
        errorText.textContent = err.message;
        errorBox.classList.remove('d-none');
    } finally {
        // Re-enable button and restore original content
        searchBtn.disabled = false;
        searchBtn.innerHTML = originalBtnContent;
    }
}

function resetView() {
    document.getElementById('editorContainer').classList.add('d-none');
    targetUserId = null;
}

async function fetchRoles() {
    try {
        let response = await fetch('/api/roles');
        let roles = await response.json();
        let select = document.getElementById('roleSelect');
        select.innerHTML = '';
        roles.forEach(role => {
            let opt = document.createElement('option');
            opt.value = role.id;
            opt.textContent = role.name;
            select.appendChild(opt);
        });
    } catch (e) {
        console.error(e);
    }
}

async function fetchAllPermissions() {
    try {
        let response = await fetch('/api/permissions');
        allPermissions = await response.json();
        document.getElementById('permCount').textContent = `${allPermissions.length} permissions`;
    } catch (e) {
        console.error(e);
    }
}

async function fetchUserDetails(id, supportId) {
    try {
        const response = await fetch(`/api/users/${id}`);
        if (!response.ok) throw new Error('User not found');

        const user = await response.json();
        let date = new Date(user.created_at);

        // Populate Identity
        document.getElementById('userSupportId').textContent = supportId.toUpperCase().trim();
        document.getElementById('userId').textContent = user.id;
        document.getElementById('userCreatedAt').textContent = new Intl.DateTimeFormat('en-GB', {
            day: 'numeric', month: 'numeric', year: 'numeric',
            hour: 'numeric', minute: '2-digit', hour12: true
        }).format(date).toLowerCase();

        // Settings
        document.getElementById('roleSelect').value = user.role_id;
        document.getElementById('statusSelect').value = user.status;

        // Special check for pending setup
        if (user.status === 'pending_setup') {
            document.getElementById('statusSelect').setAttribute('disabled', 'true');
            document.getElementById('user-subtext').textContent = "User has not completed setup yet.";
        } else {
            document.getElementById('statusSelect').removeAttribute('disabled');
            document.getElementById('user-subtext').textContent = "Changing role will reset default permissions.";
        }

        // Save Initial State
        initialState.roleId = user.role_id;
        initialState.status = user.status;

        // Permissions
        currentOverrides = user.permissions || [];
        let sortedPerms = JSON.parse(JSON.stringify(currentOverrides));
        sortedPerms.sort((a, b) => a.identifier.localeCompare(b.identifier));
        initialState.permissionsStr = JSON.stringify(sortedPerms);

        renderPermissionUI();

    } catch (e) {
        alert("Error loading user: " + e.message);
        resetView();
    }
}

function renderPermissionUI() {
    const listContainer = document.getElementById('permissionListContainer');
    const tabsContainer = document.getElementById('permCategoriesContainer');

    listContainer.innerHTML = '';
    tabsContainer.innerHTML = '';

    const grouped = allPermissions.reduce((acc, perm) => {
        const cat = perm.category || 'General';
        if (!acc[cat]) acc[cat] = [];
        acc[cat].push(perm);
        return acc;
    }, {});

    const categories = Object.keys(grouped).sort();

    categories.forEach((cat, index) => {
        const pillLi = document.createElement('li');
        pillLi.className = 'nav-item';
        const pillBtn = document.createElement('button');
        pillBtn.className = `nav-link ${index === 0 ? 'active' : ''}`;
        pillBtn.textContent = cat;
        pillBtn.onclick = () => switchTab(cat);
        pillLi.appendChild(pillBtn);
        tabsContainer.appendChild(pillLi);

        const groupDiv = document.createElement('div');
        groupDiv.className = `perm-category-group ${index === 0 ? '' : 'd-none'}`;
        groupDiv.dataset.category = cat;

        grouped[cat].forEach(perm => {
            let row = document.createElement('div');
            row.className = 'perm-item';

            let state = 'inherit';
            let override = currentOverrides.find(o => o.identifier === perm.identifier);
            if (override) state = override.is_granted ? 'grant' : 'revoke';

            let name = `perm_${perm.id}`;
            let toggleId = `perm_switch_${perm.id}`;

            row.innerHTML = `
                        <div>
                            <div class="fw-bold text-dark">${perm.identifier}</div>
                            <div class="perm-desc">${perm.description || 'No description provided.'}</div>
                        </div>
                        <div>
                            <div class="btn-group btn-group-sm" role="group">
                                <input type="radio" class="btn-check" name="${name}" id="${name}_inherit" value="inherit" ${state === 'inherit' ? 'checked' : ''}>
                                <label class="btn btn-outline-secondary" for="${name}_inherit">Inherit</label>
                                <input type="radio" class="btn-check" name="${name}" id="${name}_grant" value="grant" ${state === 'grant' ? 'checked' : ''}>
                                <label class="btn btn-outline-success" for="${name}_grant"><i class="bi bi-check-lg"></i> Allow</label>
                                <input type="radio" class="btn-check" name="${name}" id="${name}_revoke" value="revoke" ${state === 'revoke' ? 'checked' : ''}>
                                <label class="btn btn-outline-danger" for="${name}_revoke"><i class="bi bi-x-lg"></i> Deny</label>
                            </div>
                        </div>
                    `;
            groupDiv.appendChild(row);
        });
        listContainer.appendChild(groupDiv);
    });
}

function switchTab(selectedCat) {
    document.querySelectorAll('#permCategoriesContainer .nav-link').forEach(p => {
        p.classList.toggle('active', p.textContent === selectedCat);
    });
    document.querySelectorAll('.perm-category-group').forEach(g => {
        g.classList.toggle('d-none', g.dataset.category !== selectedCat);
    });
}

async function saveUserChanges() {
    if (!targetUserId) return;

    let btn = document.getElementById('saveChangesBtn');
    let payload = {};

    let roleSelect = document.getElementById('roleSelect');
    let currentRoleVal = parseInt(roleSelect.value);
    let roleName = roleSelect.options[roleSelect.selectedIndex].text.toLowerCase();

    if (currentRoleVal !== initialState.roleId) payload.role_name = roleName;

    let currentStatus = document.getElementById('statusSelect').value;
    if (currentStatus !== initialState.status) payload.status = currentStatus;

    let newOverrides = [];
    allPermissions.forEach(perm => {
        let name = `perm_${perm.id}`;
        let checked = document.querySelector(`input[name="${name}"]:checked`);
        if (checked && checked.value !== 'inherit') {
            newOverrides.push({
                identifier: perm.identifier,
                is_granted: checked.value === 'grant'
            });
        }
    });
    newOverrides.sort((a, b) => a.identifier.localeCompare(b.identifier));
    if (JSON.stringify(newOverrides) !== initialState.permissionsStr) {
        payload.permissions = newOverrides;
    }

    if (Object.keys(payload).length === 0) {
        alert("No changes detected.");
        return;
    }

    let roleNameMatches = roleName.includes('staff') || roleName.includes('leader') || roleName.includes('admin');

    if (payload.role_name && roleNameMatches) {
        pendingPayload = payload;

        let modal = new bootstrap.Modal(document.getElementById('promoteUserModal'));
        modal.show();
        return;
    }

    await sendSaveRequest(payload, btn);
}

async function confirmPromotion() {
    let name = document.getElementById('metaDisplayName').value.trim();
    let mask = document.getElementById('metaEmailMask').value.trim();

    if (!name || !mask) {
        alert("Please fill in all fields.");
        return;
    }

    pendingPayload.display_name = name;
    pendingPayload.email_mask = mask;

    let modalEl = document.getElementById('promoteUserModal');
    let modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.hide();

    let btn = document.getElementById('saveChangesBtn');
    await sendSaveRequest(pendingPayload, btn);
}

async function sendSaveRequest(payload, btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Saving...';

    try {
        let response = await fetch(`/api/users/${targetUserId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            alert("User updated successfully!");
            window.location.reload();
        } else {
            let err = await response.json();
            alert("Error: " + err.error);
        }
    } catch (e) {
        alert("Network error: " + e.message);
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-floppy-fill me-2"></i>Save Changes';
    }
}