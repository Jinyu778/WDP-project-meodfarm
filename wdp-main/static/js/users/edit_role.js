const targetRoleId = document.getElementById('targetRoleId').value;
let allPermissions = [];
let currentRolePerms = [];
let initialState = {
    name: "",
    description: "",
    priority: 0,
    permissionsStr: ""
};

document.addEventListener('DOMContentLoaded', async () => {
    await Promise.all([fetchAllPermissions(), fetchRoleDetails()]);
});

async function fetchAllPermissions() {
    try {
        let response = await fetch('/api/permissions');
        if (!response.ok) throw new Error("Failed to fetch permissions");
        allPermissions = await response.json();
    } catch (e) {
        console.error(e);
        document.getElementById('permissionListContainer').innerHTML = `<p class="text-danger p-4 text-center">Failed to load permissions list.</p>`;
    }
}

async function fetchRoleDetails() {
    try {
        const response = await fetch(`/api/roles/${targetRoleId}`);
        if (!response.ok) throw new Error('Role not found');

        const role = await response.json();
        document.getElementById('roleNameInput').value = role.name;
        document.getElementById('rolePriorityInput').value = role.priority !== undefined ? role.priority : 0;
        document.getElementById('roleDescInput').value = role.description || '';

        if (role.is_system_role) {
            document.getElementById('isSystemBadge').classList.remove('d-none');
            document.getElementById('systemRoleNotice').classList.remove('d-none');
            document.getElementById('roleNameInput').disabled = true;
            document.getElementById('rolePriorityInput').disabled = true;
        }

        let date = new Date(role.created_at);
        document.getElementById('roleCreatedAt').textContent = new Intl.DateTimeFormat('en-GB', {
            day: 'numeric', month: 'numeric', year: 'numeric',
            hour: 'numeric', minute: '2-digit', hour12: true
        }).format(date).toLowerCase();

        currentRolePerms = role.permissions || [];
        document.getElementById('permCount').textContent = `${currentRolePerms.length} enabled`;

        initialState.name = role.name;
        initialState.description = role.description || '';
        initialState.priority = role.priority !== undefined ? role.priority : 0;

        currentRolePerms.sort((a, b) => a - b);
        initialState.permissionsStr = JSON.stringify(currentRolePerms);

        renderPermissionUI();

    } catch (e) {
        alert("Error loading role: " + e.message);
    }
}

function updateEnabledPerms() {
    let checkedInputs = document.querySelectorAll('input[id^="perm_switch_"]:checked');
    document.getElementById('permCount').textContent = `${checkedInputs.length} enabled`;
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
        pillBtn.type = 'button';
        pillBtn.textContent = cat;
        pillBtn.onclick = () => switchTab(cat);

        pillLi.appendChild(pillBtn);
        tabsContainer.appendChild(pillLi);

        const groupDiv = document.createElement('div');
        groupDiv.className = `perm-category-group ${index === 0 ? '' : 'd-none'}`;
        groupDiv.dataset.category = cat;

        grouped[cat].forEach(perm => {
            const row = document.createElement('div');
            row.className = 'perm-item';

            const isEnabled = currentRolePerms.includes(perm.id);
            const toggleId = `perm_switch_${perm.id}`;

            row.innerHTML = `
                        <div>
                            <div class="fw-bold text-dark">${perm.identifier}</div>
                            <div class="perm-desc">${perm.description || 'No description provided.'}</div>
                        </div>
                        <div class="form-check form-switch">
                            <input class="form-check-input" type="checkbox" role="switch"
                                   id="${toggleId}" value="${perm.id}" onclick="updateEnabledPerms()"
                                   ${isEnabled ? 'checked' : ''}>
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

async function saveRoleChanges() {
    let btn = document.getElementById('saveChangesBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Saving...';

    let payload = {};
    let newName = document.getElementById('roleNameInput').value.trim();
    if (newName !== initialState.name) {
        payload.name = newName;
    }

    let newDesc = document.getElementById('roleDescInput').value.trim();
    if (newDesc !== initialState.description) {
        payload.description = newDesc;
    }

    let newPriority = parseInt(document.getElementById('rolePriorityInput').value) || 0;
    if (newPriority !== initialState.priority) {
        payload.priority = newPriority;
    }

    let newPerms = [];
    let allSwitches = document.querySelectorAll('.form-check-input[role="switch"]');
    allSwitches.forEach(chk => {
        if (chk.checked) {
            newPerms.push(parseInt(chk.value));
        }
    });

    newPerms.sort((a, b) => a - b);
    let newPermsStr = JSON.stringify(newPerms);

    if (newPermsStr !== initialState.permissionsStr) {
        payload.permissions = newPerms;
    }

    if (Object.keys(payload).length === 0) {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-floppy-fill me-2"></i>Save Changes';
        window.location.href = '/admin/roles';
        return;
    }

    try {
        const response = await fetch(`/api/roles/${targetRoleId}`, {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            window.location.href = '/admin/roles';
        } else {
            const err = await response.json();
            alert("Error: " + (err.error || "Update failed"));
        }
    } catch (e) {
        alert("Network error: " + e.message);
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-floppy-fill me-2"></i>Save Changes';
    }
}