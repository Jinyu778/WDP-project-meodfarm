let currentInviteRole = 'leader';

let modal;
let userIdToDelete;
let currentUserPriority = 0;

function editUser(id) {
    window.location.href = `/admin/staff/edit/${id}`
}

function deleteUser(id) {
    userIdToDelete = id;

    const modalEl = document.getElementById('deleteUserModal');
    const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
    modal.show();
}

function showInviteModal(role) {
    if (role.toLowerCase() === 'staff')
        document.getElementById('pills-staff-tab').click();
    else
        document.getElementById('pills-leader-tab').click();
    let modalEl = document.getElementById('inviteUserModal');
    let constructor = bootstrap?.Modal;
    if (!modal && constructor)
        modal = new constructor(modalEl);
    setTimeout(() => modal.show(), 500); // For invite mode update
}

function setInviteMode(role) {
    currentInviteRole = role;
    const btn = document.getElementById('generateLinkBtn');

    if (role === 'leader') {
        btn.className = 'btn btn-primary w-100 py-2 fw-bold';
        btn.innerHTML = '<i class="bi bi-link-45deg me-1"></i> Generate Leader Invite';
    } else {
        btn.className = 'btn btn-primary w-100 py-2 fw-bold';
        btn.innerHTML = '<i class="bi bi-link-45deg me-1"></i> Generate Staff Invite';
    }
}

function maskEmail(email) {
    let [user, domain] = email.split('@');
    if (user.length <= 2)
        return `${user[0]}${'*'.repeat(user.length - 1)}@${domain}`;

    return `${user[0]}${'*'.repeat(user.length - 2)}${user[user.length - 1]}@${domain}`;
}

function showInviteSuccess(link, role) {
    document.getElementById('inviteForm').classList.add('d-none');
    document.getElementById('inviteSuccess').classList.remove('d-none');

    document.getElementById('inviteLinkResult').value = link;
    document.getElementById('successRoleName').textContent = role.toLowerCase();
}

function resetInviteForm() {
    document.getElementById('inviteForm').reset();
    document.getElementById('inviteForm').classList.remove('d-none');
    document.getElementById('inviteSuccess').classList.add('d-none');
    document.getElementById('inviteError').classList.add('d-none');
}

function copyInviteLink() {
    const copyText = document.getElementById("inviteLinkResult");
    copyText.select();
    navigator.clipboard.writeText(copyText.value);

    const btn = copyText.nextElementSibling;
    const originalIcon = btn.innerHTML;
    btn.innerHTML = '<i class="bi bi-check2"></i>';
    setTimeout(() => btn.innerHTML = originalIcon, 2000);
}

document.addEventListener('DOMContentLoaded', async () => {
    let permResp = await handleApi('/api/users/permissions', { method: 'GET' });
    if (permResp) {
        let permData = await permResp.json();
        currentUserPriority = permData.role_priority || 0;
    }

    let resp = await handleApi('/api/users', { method: 'GET' });
    if (!resp) return;
    let data = await resp.json();

    let container = document.getElementById('user-list-container');
    let searchInput = document.getElementById('searchInput');
    let roleFilter = document.getElementById('roleFilter');
    let sortBy = document.getElementById('sortBy');

    let users = data.filter(u => u.role_priority <= currentUserPriority);

    let uniqueRoles = [...new Set(users.map(u => u.role))];
    roleFilter.innerHTML = '<option value="all">All Roles</option>';
    uniqueRoles.sort().forEach(role => {
        let opt = document.createElement('option');
        opt.value = role;
        opt.textContent = role;
        roleFilter.appendChild(opt);
    });

    renderUsers(users);

    searchInput.addEventListener('input', handleFilter);
    roleFilter.addEventListener('change', handleFilter);
    sortBy.addEventListener('change', handleFilter);

    function handleFilter() {
        let query = searchInput.value.toLowerCase();
        let role = roleFilter.value;
        let sort = sortBy.value;
        let filtered = users.filter(user => {
            const matchesSearch = user.display_name?.toLowerCase().includes(query) || user.email_mask?.toLowerCase().includes(query) || false;
            const matchesRole = role === 'all' || user.role === role;
            return matchesSearch && matchesRole;
        });

        filtered.sort((a, b) => {
            if (sort === 'name') return a.display_name.localeCompare(b.display_name);
            if (sort === 'status') return a.status.localeCompare(b.status);
            if (sort === 'created_at') return new Date(b.created_at) - new Date(a.created_at);
        });

        renderUsers(filtered);
    }

    function renderUsers(users) {
        container.innerHTML = '';

        if (users.length === 0) {
            container.innerHTML = `<div class="text-center py-4 text-muted">No users found.</div>`;
            return;
        }

        let userId = parseInt(sessionStorage.getItem('user_id') || localStorage.getItem('user_id'), 10);

        users.sort((a, b) => {
            if (a.id === userId) return -1;
            if (b.id === userId) return 1;
            return 0;
        });

        users.forEach(user => {
            let initials = user.display_name?.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() || 'NA';
            let roleClass = user.role === 'Leader' ? 'badge-role-leader' : user.role === 'Admin' ? 'badge-role-admin' : 'badge-role-staff';
            let statusColor = user.status === 'active' ? 'bg-success' : user.status === 'pending_setup' ? 'bg-warning' : 'bg-secondary';
            let formattedStatus = user.status === 'pending_setup' ? 'Invited' : user.status.substring(0, 1).toUpperCase() + user.status.substring(1).toLowerCase()

            let canModify = user.id !== userId && currentUserPriority >= user.role_priority;
            let disabledClass = canModify ? '' : 'disabled';

            let html = `
                <div class='user-card shadow-sm d-flex align-items-center justify-content-between flex-wrap gap-3 ${user.id === userId ? 'you' : ''}'>
                    
                    <div class="d-flex align-items-center gap-3" style="min-width: 250px;">
                        <div class="avatar-circle">${initials}</div>
                        <div>
                            <div class="d-flex align-items-center gap-2">
                                <h6 class="fw-bold mb-0 text-dark">${user.display_name || "No Display Name"}</h6>
                            </div>
                            <small class="text-muted">${user.email_mask || "No Email"}</small>
                        </div>
                    </div>
            
                    <div class="d-flex align-items-center gap-4">
                        <span class="badge rounded-pill ${roleClass} px-3 py-2">${user.role}</span>
                        <div class="d-flex align-items-center gap-2">
                            <span class="d-inline-block rounded-circle ${statusColor}" style="width: 10px; height: 10px;"></span>
                            <span class="small text-muted">${formattedStatus}</span>
                        </div>
                    </div>
            
                    <div class="d-flex align-items-center">
                        <button class="btn btn-action me-1 ${disabledClass}" onclick="editUser(${user.id})" title="Edit">
                            <i class="bi bi-pencil-square"></i>
                        </button>
                        <button class="btn btn-action delete ${disabledClass}" onclick="deleteUser(${user.id})" title="Delete">
                            <i class="bi bi-trash"></i>
                        </button>
                    </div>
                </div>
            `;
            container.insertAdjacentHTML('beforeend', html);
        });
    }

    document.getElementById('inviteForm').addEventListener('submit', async function (e) {
        e.preventDefault();

        let nameInput = document.getElementById('inviteName');
        let emailInput = document.getElementById('inviteEmail');
        let errorBox = document.getElementById('inviteError');
        let btn = document.getElementById('generateLinkBtn');

        errorBox.classList.add('d-none');
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> Generating...';

        try {
            let name = nameInput.value.trim();
            let email = emailInput.value.trim().toLowerCase();

            let blindIndex = await hashSHA256(email);
            let emailMask = maskEmail(email);

            let payload = {
                display_name: name,
                email_blind_index: blindIndex,
                email_mask: emailMask
            };

            let endpoint = currentInviteRole === 'leader' ? '/api/users/invite/leader' : '/api/users/invite/staff';
            let response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'credentials': 'include'
                },
                body: JSON.stringify(payload)
            });

            let data = await response.json();
            if (!response.ok) {
                console.error("Failed to generate token: ", response.status, response.statusText);
                return;
            }

            let rawToken = data.invite_token;
            let fullLink = `${window.location.origin}/setup?token=${rawToken}`;

            showInviteSuccess(fullLink, currentInviteRole);

        } catch (err) {
            errorBox.textContent = err.message;
            errorBox.classList.remove('d-none');
        } finally {
            btn.disabled = false;
            setInviteMode(currentInviteRole);
        }
    });

    let confirmDeleteBtn = document.getElementById('confirmDeleteBtn');
    confirmDeleteBtn.addEventListener('click', async function () {
        if (!userIdToDelete) return;

        let originalText = confirmDeleteBtn.innerHTML;
        confirmDeleteBtn.disabled = true;
        confirmDeleteBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Deleting...';

        try {
            const response = await fetch(`/api/users/${userIdToDelete}`, {
                method: 'DELETE',
                headers: {
                    'Content-Type': 'application/json'
                }
            });

            if (response.ok) {
                window.location.reload();
            } else {
                let data = await response.json();
                alert("Error: " + (data.error || "Failed to delete user."));
            }
        } catch (error) {
            console.error("Delete failed", error);
            alert("A network error occurred.");
        } finally {
            confirmDeleteBtn.disabled = false;
            confirmDeleteBtn.innerHTML = originalText;
            let modalEl = document.getElementById('deleteUserModal');
            let modal = bootstrap.Modal.getOrCreateInstance(modalEl);
            modal.hide();
        }
    });
});