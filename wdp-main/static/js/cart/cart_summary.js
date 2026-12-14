let cartItems = [];
let subtotal = 0;
let total = 0;
document.addEventListener('DOMContentLoaded', function () {
    loadCartItems();
    setupEventListeners();
});

async function loadCartItems() {
    const loadingEl = document.getElementById('loadingCart');

    try {
        const response = await fetch(`/cart/api/cart?groupbuy_id=${cartData.groupbuyId}`);
        const data = await response.json();

        if (loadingEl) loadingEl.style.display = 'none';

        if (response.ok && data.items && data.items.length > 0) {
            cartItems = data.items;
            renderCartItems();
            updateSummary();
            document.getElementById('emptyCartMessage').style.display = 'none';
        } else {
            showEmptyCart();
        }
    } catch (error) {
        console.error('Error loading cart:', error);
        if (loadingEl) loadingEl.style.display = 'none';
        showEmptyCart();
    }
}

function renderCartItems() {
    const container = document.getElementById('cartItemsList');
    container.innerHTML = '';

    cartItems.forEach((item, index) => {
        const itemElement = createCartItemElement(item, index);
        container.appendChild(itemElement);
    });
}

function createCartItemElement(item, index) {
    const div = document.createElement('div');
    div.className = 'cart-item border-bottom py-3';
    div.setAttribute('data-item-id', item.id);
    div.setAttribute('data-index', index);

    const imageHtml = item.has_image
        ? `<img src="/cart/api/products/${item.product_id}/image" class="item-image rounded" alt="${escapeHtml(item.name)}" style="max-width: 80px; max-height: 80px; object-fit: cover;">`
        : `<div class="item-image-placeholder rounded bg-light d-flex align-items-center justify-content-center" style="width: 80px; height: 80px; margin: 0 auto;">
               <i class="bi bi-image text-muted"></i>
           </div>`;

    div.innerHTML = `
        <div class="row align-items-center">
            <div class="col-md-2 text-center">
                ${imageHtml}
            </div>
            <div class="col-md-4 mt-2 mt-md-0">
                <h6 class="item-name mb-1">${escapeHtml(item.name)}</h6>
                <small class="text-muted item-unit">Per ${escapeHtml(item.unit)}</small>
            </div>
            <div class="col-md-2 mt-2 mt-md-0">
                <p class="mb-0 item-price text-muted">$${parseFloat(item.price).toFixed(2)}</p>
            </div>
            <div class="col-md-3 mt-2 mt-md-0">
                <div class="input-group input-group-sm">
                    <button class="btn btn-outline-secondary btn-decrease" type="button"
                            onclick="updateItemQuantity(${index}, -1)">
                        <i class="bi bi-dash"></i>
                    </button>
                    <input type="number"
                           class="form-control text-center item-quantity"
                           value="${item.quantity}"
                           min="1"
                           max="${item.max_quantity || 9999}"
                           onchange="changeItemQuantity(${index}, this.value)">
                    <button class="btn btn-outline-secondary btn-increase" type="button"
                            onclick="updateItemQuantity(${index}, 1)">
                        <i class="bi bi-plus"></i>
                    </button>
                </div>
            </div>
            <div class="col-md-1 text-end mt-2 mt-md-0">
                <button class="btn btn-sm btn-outline-danger btn-remove"
                        onclick="removeItem(${index})">
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        </div>
    `;

    return div;
}

async function updateItemQuantity(index, change) {
    const item = cartItems[index];
    if (!item) return;

    const newQuantity = item.quantity + change;

    if (newQuantity < 1) {
        removeItem(index);
        return;
    }

    if (item.max_quantity && newQuantity > item.max_quantity) {
        showNotification(`Maximum quantity is ${item.max_quantity}`, 'warning');
        return;
    }

    await updateQuantity(index, newQuantity);
}

async function changeItemQuantity(index, value) {
    const quantity = parseInt(value);
    const item = cartItems[index];
    if (!item) return;

    if (isNaN(quantity) || quantity < 1) {
        showNotification('Quantity must be at least 1', 'warning');
        renderCartItems();
        return;
    }

    if (item.max_quantity && quantity > item.max_quantity) {
        showNotification(`Maximum quantity is ${item.max_quantity}`, 'warning');
        renderCartItems();
        return;
    }

    await updateQuantity(index, quantity);
}

async function updateQuantity(index, newQuantity) {
    const item = cartItems[index];

    try {
        const response = await fetch(`/cart/api/update/${item.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ quantity: newQuantity })
        });

        const data = await response.json();

        if (response.ok && data.success) {
            item.quantity = newQuantity;
            renderCartItems();
            updateSummary();
            showNotification('Quantity updated', 'success');
        } else {
            throw new Error(data.error || 'Failed to update quantity');
        }
    } catch (error) {
        console.error('Error:', error);
        showNotification(error.message, 'danger');
        renderCartItems();
    }
}

async function removeItem(index) {
    const item = cartItems[index];
    if (!item) return;

    if (!confirm(`Remove ${item.name} from cart?`)) return;

    try {
        const response = await fetch(`/cart/api/remove/${item.id}`, {
            method: 'DELETE'
        });

        const data = await response.json();

        if (response.ok && data.success) {
            cartItems.splice(index, 1);

            if (cartItems.length === 0) {
                showEmptyCart();
            } else {
                renderCartItems();
                updateSummary();
            }

            showNotification('Item removed from cart', 'info');
        } else {
            throw new Error(data.error || 'Failed to remove item');
        }
    } catch (error) {
        console.error('Error:', error);
        showNotification(error.message || 'Error removing item', 'danger');
    }
}

function updateSummary() {
    subtotal = cartItems.reduce((sum, item) => {
        return sum + (parseFloat(item.price) * item.quantity);
    }, 0);

    total = subtotal;

    const itemCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);
    document.getElementById('subtotal').textContent = `$${subtotal.toFixed(2)}`;
    document.getElementById('itemCount').textContent = itemCount;
    document.getElementById('totalAmount').textContent = `$${total.toFixed(2)}`;

    updateMinimumSpendProgress();
    updateCheckoutButton();
}

function updateMinimumSpendProgress() {
    const minSpendAlert = document.getElementById('minSpendAlert');

    if (cartData.minimumSpendType === 'none') {
        if (minSpendAlert) minSpendAlert.style.display = 'none';
        return;
    }

    if (!minSpendAlert) return;

    minSpendAlert.style.display = 'block';

    let currentValue = 0;
    const targetValue = cartData.minimumSpendValue;

    if (cartData.minimumSpendType === 'spend') {
        currentValue = subtotal;
    } else if (cartData.minimumSpendType === 'quantity') {
        currentValue = cartItems.reduce((sum, item) => sum + item.quantity, 0);
    }

    const percentage = targetValue > 0 ? Math.min((currentValue / targetValue) * 100, 100) : 0;

    const progressBar = document.getElementById('minSpendProgress');
    if (progressBar) {
        progressBar.style.width = percentage + '%';
        progressBar.setAttribute('aria-valuenow', percentage);

        const minSpendText = document.getElementById('minSpendText');
        if (minSpendText) minSpendText.textContent = `${percentage.toFixed(0)}%`;

        progressBar.classList.remove('bg-danger', 'bg-warning', 'bg-success');
        if (percentage < 50) {
            progressBar.classList.add('bg-danger');
        } else if (percentage < 100) {
            progressBar.classList.add('bg-warning');
        } else {
            progressBar.classList.add('bg-success');
        }
    }
    const alertText = minSpendAlert.querySelector('small');
    if (alertText) {
        if (cartData.minimumSpendType === 'spend') {
            alertText.innerHTML = `<i class="bi bi-info-circle me-1"></i>Minimum Required: $${targetValue.toFixed(2)} (Current: $${currentValue.toFixed(2)})`;
        } else {
            alertText.innerHTML = `<i class="bi bi-info-circle me-1"></i>Minimum Required: ${targetValue} items (Current: ${currentValue})`;
        }
    }
    if (percentage >= 100) {
        minSpendAlert.classList.remove('alert-info');
        minSpendAlert.classList.add('alert-success');
    } else {
        minSpendAlert.classList.remove('alert-success');
        minSpendAlert.classList.add('alert-info');
    }
}

function updateCheckoutButton() {
    const checkoutBtn = document.getElementById('checkoutBtn');

    if (cartItems.length === 0) {
        checkoutBtn.disabled = true;
        checkoutBtn.innerHTML = '<i class="bi bi-check-circle me-2"></i>Proceed to Checkout';
        return;
    }
    if (cartData.minimumSpendType !== 'none') {
        let currentValue = 0;
        const targetValue = cartData.minimumSpendValue;

        if (cartData.minimumSpendType === 'spend') {
            currentValue = subtotal;
        } else if (cartData.minimumSpendType === 'quantity') {
            currentValue = cartItems.reduce((sum, item) => sum + item.quantity, 0);
        }

        if (targetValue > 0 && currentValue < targetValue) {
            checkoutBtn.disabled = true;
            checkoutBtn.innerHTML = '<i class="bi bi-exclamation-circle me-2"></i>Minimum Not Met';
            return;
        }
    }

    checkoutBtn.disabled = false;
    checkoutBtn.innerHTML = '<i class="bi bi-check-circle me-2"></i>Proceed to Checkout';
}

function showEmptyCart() {
    document.getElementById('cartItemsList').innerHTML = '';
    document.getElementById('emptyCartMessage').style.display = 'block';
    document.getElementById('subtotal').textContent = '$0.00';
    document.getElementById('itemCount').textContent = '0';
    document.getElementById('totalAmount').textContent = '$0.00';
    document.getElementById('checkoutBtn').disabled = true;
}

async function clearAllItems() {
    if (!confirm('Are you sure you want to clear your entire cart?')) return;

    try {
        const response = await fetch('/cart/api/clear', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ groupbuy_id: cartData.groupbuyId })
        });

        const data = await response.json();

        if (response.ok) {
            cartItems = [];
            showEmptyCart();
            showNotification('Cart cleared', 'info');
        } else {
            throw new Error(data.error || 'Failed to clear cart');
        }
    } catch (error) {
        console.error('Error:', error);
        showNotification(error.message || 'Error clearing cart', 'danger');
    }
}

async function proceedToCheckout() {
    const checkoutBtn = document.getElementById('checkoutBtn');
    if (checkoutBtn.disabled) return;

    checkoutBtn.disabled = true;
    checkoutBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Processing...';

    try {
        const response = await fetch('/cart/api/checkout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                groupbuy_id: cartData.groupbuyId
            })
        });

        const data = await response.json();

        if (response.ok && data.success) {
            showNotification('Order placed successfully!', 'success');
            setTimeout(() => {
                window.location.href = '/orders/buyer';
            }, 1500);
        } else {
            throw new Error(data.error || 'Failed to place order');
        }
    } catch (error) {
        console.error('Error:', error);
        showNotification(error.message, 'danger');

        checkoutBtn.disabled = false;
        checkoutBtn.innerHTML = '<i class="bi bi-check-circle me-2"></i>Proceed to Checkout';
    }
}

function setupEventListeners() {
    document.getElementById('clearAllBtn').addEventListener('click', clearAllItems);
    document.getElementById('checkoutBtn').addEventListener('click', proceedToCheckout);
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text || '';
    return div.innerHTML;
}

function showNotification(message, type = 'info') {
    const existingToasts = document.querySelectorAll('.alert.position-fixed');
    existingToasts.forEach(toast => toast.remove());

    const toast = document.createElement('div');
    toast.className = `alert alert-${type} alert-dismissible fade show position-fixed`;
    toast.style.cssText = 'top: 20px; right: 20px; z-index: 9999; min-width: 300px; box-shadow: 0 4px 6px rgba(0,0,0,0.1);';
    toast.setAttribute('role', 'alert');

    const icons = {
        success: 'check-circle', warning: 'exclamation-triangle',
        danger: 'x-circle', info: 'info-circle'
    };

    toast.innerHTML = `
        <i class="bi bi-${icons[type] || 'info-circle'}-fill me-2"></i>
        ${message}
        <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
    `;

    document.body.appendChild(toast);
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 150);
    }, 3000);
}
