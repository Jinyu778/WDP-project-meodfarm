let targetUserId = document.getElementById('targetUserId').value;
let allPermissions = [];
let currentOverrides = [];

let initialState = {
    roleId: null,
    status: null,
    permissionsStr: ""
};

document.addEventListener('DOMContentLoaded', async () => {
    await Promise.all([fetchRoles(), fetchAllPermissions(), fetchUserDetails()]);
});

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
        console.error("Failed to load roles", e);
    }
}

async function fetchAllPermissions() {
    try {
        let response = await fetch('/api/permissions');
        if (!response.ok) throw new Error("Failed to fetch permissions");
        allPermissions = await response.json();
        document.getElementById('permCount').textContent = `${allPermissions.length} permissions`;
    } catch (e) {
        console.error(e);
        document.getElementById('permissionListContainer').innerHTML = `<p class="text-danger p-4 text-center">Failed to load permissions list.</p>`;
    }
}

async function fetchUserDetails() {
    try {
        const response = await fetch(`/api/users/${targetUserId}`);
        if (!response.ok) throw new Error('User not found');

        const user = await response.json();
        let date = new Date(user.created_at);

        document.getElementById('userDisplayName').textContent = user.display_name || 'Unknown';
        document.getElementById('userEmailMask').textContent = user.email_mask;
        document.getElementById('userId').textContent = `${user.support_id || user.id}`;
        document.getElementById('userInitials').textContent = user.display_name?.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() || 'NA';
        document.getElementById('userCreatedAt').textContent = new Intl.DateTimeFormat('en-GB', {
            day: 'numeric', month: 'numeric', year: 'numeric',
            hour: 'numeric', minute: '2-digit', hour12: true
        }).format(date).toLowerCase();

        // User Role and Status (delay for race condition when populating roleSelect and statusSelect)
        setTimeout(() => {
            document.getElementById('roleSelect').value = user.role_id;
            document.getElementById('statusSelect').value = user.status;

            if (user.status === 'pending_setup') {
                document.getElementById('statusSelect').setAttribute('disabled', 'true');
                document.getElementById('user-subtext').textContent = "You cannot change this user's status at this time.";
            }

            initialState.roleId = user.role_id;
            initialState.status = user.status;

            let spinner = document.getElementById('roleSpinner');
            if (spinner) spinner.remove();
        }, 350);

        currentOverrides = user.permissions || [];

        let sortedPerms = JSON.parse(JSON.stringify(currentOverrides));
        sortedPerms.sort((a, b) => a.identifier.localeCompare(b.identifier));
        initialState.permissionsStr = JSON.stringify(sortedPerms);

        renderPermissionUI();

    } catch (e) {
        alert("Error loading user: " + e.message);
    }
}

function renderPermissionUI() {
    let listContainer = document.getElementById('permissionListContainer');
    let tabsContainer = document.getElementById('permCategoriesContainer');

    listContainer.innerHTML = '';
    tabsContainer.innerHTML = '';

    let grouped = allPermissions.reduce((acc, perm) => {
        let cat = perm.category || 'General';
        if (!acc[cat]) acc[cat] = [];
        acc[cat].push(perm);
        return acc;
    }, {});

    let categories = Object.keys(grouped).sort();

    categories.forEach((cat, index) => {
        // Create Pill
        let pillLi = document.createElement('li');
        pillLi.className = 'nav-item';

        let pillBtn = document.createElement('button');
        pillBtn.className = `nav-link ${index === 0 ? 'active' : ''}`;
        pillBtn.id = `tab-${cat.replace(/\s+/g, '-')}`;
        pillBtn.type = 'button';
        pillBtn.textContent = cat;
        pillBtn.onclick = () => switchTab(cat);

        pillLi.appendChild(pillBtn);
        tabsContainer.appendChild(pillLi);
        let groupDiv = document.createElement('div');
        groupDiv.className = `perm-category-group ${index === 0 ? '' : 'd-none'}`;
        groupDiv.dataset.category = cat;

        // Render
        grouped[cat].forEach(perm => {
            let row = document.createElement('div');
            row.className = 'perm-item';

            let state = 'inherit';
            let override = currentOverrides.find(o => o.identifier === perm.identifier);
            if (override) {
                state = override.is_granted ? 'grant' : 'revoke';
            }

            let name = `perm_${perm.id}`;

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
    const pills = document.querySelectorAll('#permCategoriesContainer .nav-link');
    pills.forEach(p => {
        if (p.textContent === selectedCat) p.classList.add('active');
        else p.classList.remove('active');
    });

    const groups = document.querySelectorAll('.perm-category-group');
    groups.forEach(g => {
        if (g.dataset.category === selectedCat) g.classList.remove('d-none');
        else g.classList.add('d-none');
    });
}

async function saveUserChanges() {
    const btn = document.getElementById('saveChangesBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Saving...';

    let payload = {};
    let currentRole = parseInt(document.getElementById('roleSelect').value);
    if (currentRole !== initialState.roleId) {
        payload.role_id = currentRole;
    }

    let currentStatus = document.getElementById('statusSelect').value;
    if (currentStatus !== initialState.status) {
        payload.status = currentStatus;
    }

    const newOverrides = [];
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

    // Sort for string comparison
    newOverrides.sort((a, b) => a.identifier.localeCompare(b.identifier));
    let newPermissionsStr = JSON.stringify(newOverrides);

    if (newPermissionsStr !== initialState.permissionsStr) {
        payload.permissions = newOverrides;
    }

    if (Object.keys(payload).length === 0) {
        window.location.href = '/admin/staff';
        return;
    }

    try {
        let response = await fetch(`/api/users/${targetUserId}`, {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            setTimeout(() => window.location.href = '/admin/staff', 500);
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