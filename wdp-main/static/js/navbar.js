document.addEventListener("DOMContentLoaded", async function () {
    const navContainer = document.getElementById("nav-items-container");
    const authContainer = document.getElementById("auth-items-container");
    const currentPath = window.location.pathname;

    const menuItems = [
        { name: "Join a Groupbuy", url: "/cart/join", permissions: ['groupbuy.join'] },
        {
            name: "View Orders",
            dropdown: true,
            id: "order_management",
            children: [
                { name: "My Orders (Buyer)", url: "/orders/buyer", permissions: ["order.view_own"] },
                { name: "All Orders (Leader)", url: "/orders/leader", permissions: ["order.view_own"] },
                { name: "All Orders (Staff)", url: "/orders/staff", permissions: ["order.view_all"] },
            ]
        },
        { name: "My Groupbuys", url: "/groupbuys/my", permissions: ["groupbuy.view_own"] },
        { name: "All Groupbuys", url: "/groupbuys/staff", permissions: ["groupbuy.view_all"] },
        {
            name: "Product Management",
            dropdown: true,
            id: "product_management",
            children: [
                { name: "Manage Products", url: "/products", permissions: ["products.view_list"] },
                { name: "Manage Categories", url: "/product-categories", permissions: ["products.categories.view_list"] },
            ]
        },
        {
            name: "User Management",
            dropdown: true,
            id: "user_management",
            children: [
                { name: "Manage Staff & Leaders", url: "/admin/staff", permissions: ["user.view_list"] },
                { name: "Manage Support ID", url: "/admin/support", permissions: ["user.view_details"] },
                { name: "Security Logs", url: "/admin/security", permissions: ["security.audit"] }
            ]
        },
        { name: "Manage Roles", url: "/admin/roles", permissions: ["role.view_list"] },
    ];

    async function fetchPermissions(logged) {
        if (!logged) return [];

        try {
            let response = await fetch('/api/users/permissions', {
                method: 'GET',
                credentials: 'include'
            });

            if (response.ok) {
                let data = await response.json();
                // Extract permissions array from response object
                return data.permissions || [];
            } else {
                console.error("Failed to fetch permissions");
                return [];
            }
        } catch (error) {
            console.error("Error fetching permissions:", error);
            return [];
        }
    }

    let loggedInResp = await fetch('/api/users/verify', {
        method: 'POST',
        credentials: 'include'
    });
    let loggedIn = loggedInResp.ok;

    if (loggedIn) {
        let data = await loggedInResp.json();

        if (data.action === 'REFRESH') {
            let storage = localStorage.getItem('role') ? localStorage : sessionStorage;
            storage.setItem('role', data.new_role);
            if (data.require_reload) {
                alert("The page will now refresh as your permissions have changed.");
                window.location.reload();
                return;
            }
        }
    } else {
        try {
            let data = await loggedInResp.json();
            if (data.action === 'LOGOUT') {
                sessionStorage.clear();
                localStorage.clear();
                sessionStorage.setItem('temp_auth_message', data.message || "Session expired.")
                setTimeout(() => window.location.href = '/auth?type=login', 200);
            }
        } catch (e) {
        }
    }

    let userPermissions = await fetchPermissions(loggedIn);
    window.AVAILABLE_PERMISSIONS = userPermissions || [];

    document.dispatchEvent(new CustomEvent('permissions_loaded', { detail: { permissions: userPermissions } }));

    menuItems.forEach(item => {

        // LOGIC FOR DROPDOWNS
        if (item.dropdown) {
            // let visibleChildren = item.children.filter(child => {
            //     return child.permissions.length === 0 || child.permissions.some(p => userPermissions.includes(p));
            // });

            // Override to display all children for dropdowns
            let visibleChildren = item.children

            if (visibleChildren.length > 0) {
                let li = document.createElement("li");
                li.className = "nav-item dropdown";

                let isActive = visibleChildren.some(child => currentPath.startsWith(child.url));

                li.innerHTML = `
                    <a class="nav-link dropdown-toggle ${isActive ? 'active' : ''}" style="z-index: 9999;" href="#" id="${item.id}" role="button" data-bs-toggle="dropdown" aria-expanded="false">
                        ${item.name}
                    </a>
                    <ul class="dropdown-menu" aria-labelledby="${item.id}">
                        ${visibleChildren.map(child => {
                    let active = currentPath.startsWith(child.url);
                    return `<li><a class="dropdown-item ${active ? 'active' : ''}" href="${child.url}">${child.name}</a></li>`;
                }).join('')}
                    </ul>
                `;
                navContainer.appendChild(li);
            }
        } else {
            // let isPublic = !item.permissions || item.permissions.length === 0;
            // let hasPermission = item.permissions && item.permissions.some(p => userPermissions.includes(p));

            // Override to display all items for non-dropdowns
            let isPublic = true;
            let hasPermission = true;

            if (isPublic || hasPermission) {
                let li = document.createElement("li");
                li.className = "nav-item";

                let a = document.createElement("a");
                a.className = "nav-link";
                a.href = item.url;
                a.innerText = item.name;

                if (item.url === "/" && currentPath === "/") {
                    a.classList.add("active");
                    a.setAttribute("aria-current", "page");
                } else if (item.url !== "/" && currentPath.startsWith(item.url)) {
                    a.classList.add("active");
                }

                li.appendChild(a);
                navContainer.appendChild(li);
            }
        }
    });

    if (loggedIn) {
        let name = sessionStorage.getItem('name') || localStorage.getItem('name');
        authContainer.innerHTML = `
            <li class="nav-item dropdown">
					<a class="nav-link user-pill dropdown-toggle d-flex align-items-center gap-2" href="#" id="navbarDropdown" role="button" data-bs-toggle="dropdown" aria-expanded="false">
						<i class="bi bi-person-circle fs-5"></i>
						<span id="name-field">${name}</span> </a>
					<ul class="dropdown-menu dropdown-menu-end" aria-labelledby="navbarDropdown">
						<li><a class="dropdown-item text-danger" href="/api/users/logout">Logout</a></li>
					</ul>
				</li>
			`;
    } else {
        authContainer.innerHTML = `
            <li class="nav-item"><a class="nav-link" href="/auth?type=login">Login</a></li>
            <li class="nav-item"><a class="nav-link" href="/auth?type=register">Register</a></li>
        `;
    }
});