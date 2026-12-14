let allRoles = [];
let roleIdToDelete = null;
let currentUserPriority = 0;

document.addEventListener('DOMContentLoaded', () => {
    fetchRoles();

    document.getElementById('searchInput').addEventListener('input', renderRoles);
    document.getElementById('sortBy').addEventListener('change', renderRoles);
    document.getElementById('createRoleForm').addEventListener('submit', handleCreateRole);
    document.getElementById('confirmDeleteBtn').addEventListener('click', executeDeleteRole);
});

async function fetchRoles() {
    const container = document.getElementById('role-list-container');

    try {
        let permResp = await fetch('/api/users/permissions', { method: 'GET', credentials: 'include' });
        if (permResp.ok) {
            let permData = await permResp.json();
            currentUserPriority = permData.role_priority || 0;
        }

        const response = await fetch('/api/roles', {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' }
        });

        if (!response.ok) {
            if (response.status === 403) {
                container.innerHTML = `<div class="alert alert-danger text-center shadow-sm">You do not have permission to view roles.</div>`;
                return;
            }
            throw new Error("Failed to load roles.");
        }

        allRoles = (await response.json()).filter(role => role.priority <= currentUserPriority);
        renderRoles();

    } catch (error) {
        console.error(error);
        container.innerHTML = `
            <div class="text-center py-5 text-danger">
                <i class="bi bi-exclamation-circle fs-1"></i>
                <p class="mt-2 fw-bold">Error loading roles</p>
                <small class="text-muted">${error.message}</small>
            </div>
        `;
    }
}

async function handleCreateRole(e) {
    e.preventDefault();

    const nameInput = document.getElementById('roleName');
    const priorityInput = document.getElementById('rolePriority');
    const descInput = document.getElementById('roleDescription');
    const btn = document.getElementById('createBtn');
    const errorBox = document.getElementById('createError');

    const name = nameInput.value.trim();
    const priority = parseInt(priorityInput.value) || 0;
    const desc = descInput.value.trim();

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Creating...';
    errorBox.classList.add('d-none');

    try {
        const response = await fetch('/api/roles', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: name,
                description: desc,
                priority: priority,
                is_system_role: false
            })
        });

        const data = await response.json();

        if (response.ok) {
            const modalEl = document.getElementById('createRoleModal');
            const modal = bootstrap.Modal.getInstance(modalEl);
            modal.hide();

            fetchRoles();

            if (confirm(`Role "${name}" created! Do you want to configure its permissions now?`)) {
                window.location.href = `/admin/roles/edit/${data.id}`;
            }
        } else {
            throw new Error(data.error || "Failed to create role");
        }
    } catch (err) {
        errorBox.textContent = err.message;
        errorBox.classList.remove('d-none');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-check-lg me-1"></i> Create Role';
    }
}

async function executeDeleteRole() {
    if (!roleIdToDelete) return;

    const btn = document.getElementById('confirmDeleteBtn');
    const originalText = btn.innerHTML;

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Deleting...';

    try {
        const response = await fetch(`/api/roles/${roleIdToDelete}`, {
            method: 'DELETE'
        });

        const data = await response.json();

        if (response.ok) {
            const modalEl = document.getElementById('deleteRoleModal');
            const modal = bootstrap.Modal.getInstance(modalEl);
            modal.hide();

            fetchRoles();
        } else {
            if (response.status === 409) {
                alert(`Error: There are users assigned to this role. Reassign these users first.`);
            } else if (response.status === 403) {
                alert(`Error: This role is a system role.`);
            } else {
                alert("Error: " + (data.error || "Failed to delete role"));
            }
        }
    } catch (err) {
        console.error(err);
        alert("A network error occurred.");
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalText;
        roleIdToDelete = null;
    }
}

function renderRoles() {
    const container = document.getElementById('role-list-container');
    const searchVal = document.getElementById('searchInput').value.toLowerCase();
    const sortVal = document.getElementById('sortBy').value;
    let filtered = allRoles.filter(role => {
        return role.name.toLowerCase().includes(searchVal) ||
            (role.description && role.description.toLowerCase().includes(searchVal));
    });

    filtered.sort((a, b) => {
        if (sortVal === 'name') {
            return a.name.localeCompare(b.name);
        } else if (sortVal === 'users_count') {
            const countA = a.user_count || 0;
            const countB = b.user_count || 0;
            return countB - countA;
        } else if (sortVal === 'priority') {
            const pA = a.priority !== undefined ? a.priority : 0;
            const pB = b.priority !== undefined ? b.priority : 0;
            return pB - pA;
        }
        return 0;
    });

    container.innerHTML = '';

    if (filtered.length === 0) {
        container.innerHTML = `
            <div class="text-center py-5 text-muted">
                <i class="bi bi-search fs-1"></i>
                <p class="mt-2">No roles found matching "${searchVal}".</p>
            </div>
        `;
        return;
    }

    filtered.forEach(role => {
        const cardHTML = buildRoleCard(role);
        const wrapper = document.createElement('div');
        wrapper.innerHTML = cardHTML;
        container.appendChild(wrapper.firstElementChild);
    });
}

function buildRoleCard(role) {
    let isSystem = role.is_system_role === 1 || role.is_system_role === true;
    let count = role.user_count !== undefined ? role.user_count : '?';
    let priority = role.priority !== undefined ? role.priority : 0;

    let deleteButtonHTML = !isSystem ? `
        <button class="btn btn-action delete" onclick="showDeleteModal(${role.id})" title="Delete Role">
            <i class="bi bi-trash"></i>
        </button>
    ` : `
        <div class="d-inline-block" tabindex="0" title="System roles cannot be deleted" style="opacity: 0.3; cursor: not-allowed;">
            <button class="btn btn-action delete disabled" type="button" disabled>
                <i class="bi bi-trash"></i>
            </button>
        </div>
    `;

    return `
    <div class='role-card shadow-sm d-flex align-items-center justify-content-between flex-wrap gap-3'>
        
        <div class="d-flex align-items-center gap-3">
            <div class="role-icon position-relative">
                <i class="bi bi-shield-lock"></i> 
                <span class="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-dark border border-light" 
                      title="Priority Level" style="font-size: 0.6rem;">
                    ${priority}
                </span>
            </div>
            <div>
                <div class="d-flex align-items-center gap-2">
                    <h6 class="fw-bold mb-0 text-dark">${escapeHtml(role.name)}</h6>
                    ${isSystem ? '<span class="badge badge-role-system" style="font-size: 0.7rem;">System</span>' : ''}
                </div>
                <small class="text-muted d-block text-truncate" style="max-width: 350px;">
                    ${role.description ? escapeHtml(role.description) : 'No description provided.'}
                </small>
            </div>
        </div>

        <div class="d-flex align-items-center gap-4">
            <div class="text-end d-none d-md-block">
                <span class="d-block fw-bold text-dark h5 mb-0">${count}</span>
                <span class="small text-muted">user${count > 1 || count == 0 ? 's' : ''}</span>
            </div>
            
            <div class="vr mx-2 text-muted opacity-25 d-none d-md-block"></div>

            <div class="d-flex align-items-center">
                <a href="/admin/roles/edit/${role.id}" class="btn btn-action me-1" title="Edit Permissions">
                    <i class="bi bi-pencil-square"></i>
                </a>
                
                ${deleteButtonHTML}
            </div>
        </div>
    </div>
    `;
}

function showCreateModal() {
    const modalEl = document.getElementById('createRoleModal');
    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);

    document.getElementById('createRoleForm').reset();
    document.getElementById('createError').classList.add('d-none');
    document.getElementById('rolePriority').value = 1;

    modal.show();
}

function showDeleteModal(id) {
    roleIdToDelete = id;
    const modalEl = document.getElementById('deleteRoleModal');
    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();
}

function escapeHtml(text) {
    if (!text) return text;
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}